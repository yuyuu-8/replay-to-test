import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Journal, Plan, RunResult } from '@rtt/core';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { openDb, type Db } from '../src/db.ts';
import { diskStore } from '../src/files.ts';
import { Recordings, type Recording, type Run } from '../src/recordings.ts';
import { openAt, startQueue, type OpenRunner, type Queue } from '../src/worker.ts';

const KEY = 'test-key';
const SITE = 'http://localhost:4310';

function journal(title = 'Bug', origin = SITE): Journal {
  const target = (value: string) => ({
    candidates: [{ by: 'css' as const, value, matches: 1, index: 0 }],
  });
  return {
    version: 1,
    title,
    viewport: { width: 1000, height: 700 },
    steps: [
      { id: 'open', at: 0, kind: 'navigate', url: `${origin}/?bugs=x` },
      { id: 'noise', at: 500, kind: 'click', target: target('#noise') },
      { id: 'last', at: 900, kind: 'click', target: target('#last') },
    ],
    assertion: { check: 'count', target: target('li'), expected: 0, observed: 1 },
    assertedAt: 1_500,
  };
}

const events = [
  { type: 4, timestamp: 1, data: {} },
  { type: 2, timestamp: 2, data: {} },
];

const outcome = (plan: Plan, passed: boolean): RunResult => ({
  steps: plan.steps.map(({ id }) => ({ id, passed: true, durationMs: 1 })),
  assertion: { passed, durationMs: 1, ...(passed ? {} : { actual: 1 }) },
});

let directory: string;
let db: Db;
let queue: Queue;
let app: FastifyInstance;
let siteIsUp = true;
const close = vi.fn(async () => {});
const openRunner = vi.fn<OpenRunner>(async () => ({
  // The bug is there unless the page is opened without `?bugs=`.
  run: async ({ plan, watch }) => {
    if (!siteIsUp) return { infrastructureError: 'ECONNREFUSED', steps: [] };
    const [first] = plan.steps;
    const seen = watch ? { seen: plan.steps.map(({ id }) => id === 'last') } : {};
    return { ...seen, ...outcome(plan, first?.kind === 'goto' && !first.path.includes('bugs=')) };
  },
  close,
}));

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'rtt-'));
  // The embedded database by default, a real server when there is one, as in CI.
  const databaseUrl = process.env.TEST_DATABASE_URL;
  db = await openDb(databaseUrl);
  const recordings = new Recordings(db);
  const files = diskStore(directory);
  const changes = new EventEmitter();
  const changed = (id: string) => changes.emit('changed', id);
  queue = await startQueue({
    db,
    ...(databaseUrl ? { databaseUrl } : {}),
    recordings,
    files,
    openRunner,
    changed,
    parallel: 1,
  });
  app = createApp({ recordings, files, queue, key: KEY, changes });
});

afterAll(async () => {
  await app.close();
  await queue.stop();
  await db.close();
  await rm(directory, { recursive: true });
});

const bearer = { authorization: `Bearer ${KEY}` };
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
const api = (method: Method, url: string, payload?: object, headers: object = bearer) =>
  app.inject({ method, url, headers: { ...headers }, ...(payload ? { payload } : {}) });

async function upload(body: object = { journal: journal(), events }) {
  const response = await api('POST', '/api/recordings', body);
  return response.json<{ id: string }>().id;
}

const details = async (id: string) =>
  (await api('GET', `/api/recordings/${id}`)).json<Recording & { runs: Run[]; code: string }>();

const settled = (id: string, status: string) =>
  vi.waitFor(async () => expect((await details(id)).status).toBe(status), {
    timeout: 20_000,
    interval: 100,
  });

describe('access', () => {
  it('needs the key', async () => {
    expect((await api('GET', '/api/recordings', undefined, {})).statusCode).toBe(401);
    const wrong = { authorization: 'Bearer nope' };
    expect((await api('GET', '/api/recordings', undefined, wrong)).statusCode).toBe(401);
  });

  it('ignores unknown host names', async () => {
    const headers = { ...bearer, host: 'evil.example' };
    expect((await api('GET', '/api/recordings', undefined, headers)).statusCode).toBe(421);
  });

  it('takes a cookie, but not for changes that come from other sites', async () => {
    const login = await app.inject({ url: `/login?key=${KEY}` });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    expect(cookie).not.toContain(KEY);
    expect((await api('GET', '/api/recordings', undefined, { cookie })).statusCode).toBe(200);

    const site = { origin: 'http://other.test', allowed: false };
    const from = (origin: string) =>
      api('PUT', '/api/sites', site, { cookie, origin, host: 'localhost:4300' });
    expect((await from('http://evil.example')).statusCode).toBe(403);
    // Another program on the same machine is another site too.
    expect((await from('http://localhost:4310')).statusCode).toBe(403);
    expect((await from('http://localhost:4300')).statusCode).toBe(200);
    expect((await api('PUT', '/api/sites', site, { cookie })).statusCode).toBe(403);
  });
});

describe('uploads', () => {
  const packed = (body: Buffer) =>
    app.inject({
      method: 'POST',
      url: '/api/recordings',
      headers: { ...bearer, 'content-type': 'application/json', 'content-encoding': 'gzip' },
      payload: gzipSync(body),
    });

  it('accepts gzip and gives the events back', async () => {
    const response = await packed(Buffer.from(JSON.stringify({ journal: journal(), events })));
    expect(response.statusCode).toBe(201);
    const { id } = response.json<{ id: string }>();
    const replay = await api('GET', `/api/recordings/${id}/events`);
    expect(replay.headers['content-encoding']).toBe('gzip');
  });

  it('stops a zip bomb', async () => {
    expect((await packed(Buffer.alloc(130 * 1024 * 1024))).statusCode).toBe(400);
  });

  it('says what is wrong with a recording', async () => {
    const empty = await api('POST', '/api/recordings', { journal: journal(), events: [] });
    expect(empty.statusCode).toBe(400);
    const [, ...steps] = journal().steps;
    const body = { journal: { ...journal(), steps }, events };
    expect((await api('POST', '/api/recordings', body)).statusCode).toBe(422);
  });

  it('hides files behind known names', async () => {
    const run = '00000000-0000-4000-8000-000000000000';
    expect((await api('GET', `/api/runs/${run}/..%2f..%2fkey`)).statusCode).toBe(404);
    expect((await api('GET', '/api/recordings/not-an-id')).statusCode).toBe(404);
  });
});

describe('processing', () => {
  const allow = (allowed = true) => api('PUT', '/api/sites', { origin: SITE, allowed });

  it('waits for a permission, then shortens the test and confirms the fix', async () => {
    await allow(false);
    const id = await upload();
    expect((await details(id)).status).toBe('waiting');
    expect(openRunner).not.toHaveBeenCalled();

    await allow();
    await settled(id, 'done');
    const done = await details(id);
    expect(done.judgement?.verdict).toBe('reproduced');
    expect(done.plan?.steps.map((step) => step.id)).toEqual(['open', 'last']);
    expect(done.confirmed).toBe(false);
    expect(done.code).toContain("page.goto('/?bugs=x')");
    expect(close).toHaveBeenCalled();

    const fixedUrl = `${SITE}/`;
    expect((await api('POST', `/api/recordings/${id}/verify`, { fixedUrl })).statusCode).toBe(202);
    await vi.waitFor(async () => expect((await details(id)).confirmed).toBe(true), 20_000);
  }, 40_000);

  it('retries when the site is away and then says so', async () => {
    await allow();
    siteIsUp = false;
    const id = await upload();
    await settled(id, 'error');
    expect((await details(id)).error).toBe('ECONNREFUSED');
    siteIsUp = true;
    await api('POST', `/api/recordings/${id}/process`, {});
    await settled(id, 'done');
  }, 40_000);

  it('keeps comments and deletes everything together', async () => {
    const id = await upload();
    await api('POST', `/api/recordings/${id}/comments`, { atMs: 700, body: ' Here ' });
    const { comments } = (await details(id)) as unknown as { comments: { body: string }[] };
    expect(comments).toMatchObject([{ atMs: 700, body: 'Here' }]);
    expect((await api('DELETE', `/api/recordings/${id}`)).statusCode).toBe(204);
    expect((await api('GET', `/api/recordings/${id}`)).statusCode).toBe(404);
  });
});

describe('stopping', () => {
  it('does not wait for open pages', async () => {
    const id = await upload();
    const own = createApp({
      recordings: new Recordings(db),
      files: diskStore(directory),
      queue,
      key: KEY,
      changes: new EventEmitter(),
    });
    const address = await own.listen({ port: 0, host: '127.0.0.1' });
    const stream = await fetch(`${address}/api/recordings/${id}/changes`, { headers: bearer });
    expect(stream.status).toBe(200);
    const started = Date.now();
    await own.close();
    expect(Date.now() - started).toBeLessThan(2_000);
    await stream.body?.cancel().catch(() => undefined);
  });
});

describe('openAt', () => {
  it('moves the test to the address of the fixed version', () => {
    const plan = {
      steps: [{ id: 'a', kind: 'goto', path: '/x', title: 'Open' }],
    } as unknown as Plan;
    const moved = openAt(plan, 'http://fixed.test:81/y?z=1#h');
    expect(moved.baseUrl).toBe('http://fixed.test:81');
    expect(moved.plan.steps[0]).toMatchObject({ path: '/y?z=1#h' });
  });
});
