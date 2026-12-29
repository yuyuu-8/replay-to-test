import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { judge, planSchema, type Plan } from '@rtt/core';
import {
  buildRunnerImage,
  openDockerSession,
  removeOrphans,
  type DockerSession,
} from '../src/index.ts';

test.skip(!process.env.RTT_DOCKER, 'Set RTT_DOCKER=1 to run tests that need Docker');

const JOBS = fileURLToPath(new URL('../.data', import.meta.url));

let allowed: Server;
let forbidden: Server;
let visits = 0;
let session: DockerSession;
let origin: string;
let outside: string;

const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, () => resolve(`http://localhost:${(server.address() as AddressInfo).port}`)),
  );

test.beforeAll(async () => {
  test.setTimeout(300_000);
  await buildRunnerImage();
  forbidden = createServer((_, response) => {
    visits += 1;
    response.setHeader('Access-Control-Allow-Origin', '*').end('secret');
  });
  outside = await listen(forbidden);
  allowed = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/redirect') return response.writeHead(302, { Location: outside }).end();
    response.end(`<p id="origin"></p><p id="fetch">waiting</p><script>
      document.querySelector('#origin').textContent = location.origin + ' ' + isSecureContext;
      const show = (text) => (document.querySelector('#fetch').textContent = text);
      Promise.any(${JSON.stringify([outside, 'http://example.com', 'https://example.com'])}
        .map((url) => fetch(url).then((r) => (r.ok ? r.text() : Promise.reject()))))
        .then(() => show('reached'), () => show('blocked'));
    </script>`);
  });
  origin = await listen(allowed);
  session = await openDockerSession([origin]);
});

test.afterAll(async () => {
  await session?.close();
  allowed?.close();
  forbidden?.close();
});

function plan(path: string, selector: string, expected: string, observed: string): Plan {
  const candidates = [{ by: 'css', value: selector, matches: 1, index: 0 }];
  return planSchema.parse({
    version: 1,
    title: 'Isolation',
    origin,
    viewport: { width: 800, height: 600 },
    steps: [{ id: 'open', kind: 'goto', path, title: 'Open' }],
    assertion: { check: 'text', expected, observed, target: { candidates, pick: 0 } },
  });
}

async function run(tested: Plan) {
  await mkdir(JOBS, { recursive: true });
  const dir = await mkdtemp(join(JOBS, 'docker-'));
  const result = await session.run({ plan: tested, baseUrl: origin, dir });
  const files = await readdir(join(dir, 'out'), { recursive: true }).catch(() => []);
  await rm(dir, { recursive: true });
  return { result, files, judgement: judge(tested, result) };
}

test('localhost stays localhost inside the container', async () => {
  const tested = plan('/', '#origin', `${origin} true`, '-');
  const { result, files } = await run(tested);
  expect(result).toMatchObject({ assertion: { passed: true } });
  expect(files.some((file) => file.endsWith('trace.zip'))).toBe(true);
});

test('a page cannot reach other addresses', async () => {
  const { result } = await run(plan('/', '#fetch', 'blocked', '-'));
  expect(result).toMatchObject({ assertion: { passed: true } });
  expect(visits).toBe(0);
  expect(await session.blocked()).toEqual(
    expect.arrayContaining([new URL(outside).host, 'example.com:80', 'example.com:443']),
  );
});

test('a redirect does not lead out', async () => {
  const { judgement } = await run(plan('/redirect', 'body', 'secret', '-'));
  expect(judgement).toMatchObject({ verdict: 'infrastructure-error' });
  expect(judgement.detail).toContain('not in the list of allowed addresses');
  expect(visits).toBe(0);
});

test('a site that is down is not a broken test', async () => {
  const closed = createServer();
  const address = await listen(closed);
  closed.close();
  const own = await openDockerSession([address]);
  const tested = plan('/', 'body', 'a', 'b');
  await mkdir(JOBS, { recursive: true });
  const dir = await mkdtemp(join(JOBS, 'docker-'));
  const judgement = judge(tested, await own.run({ plan: tested, baseUrl: address, dir }));
  await own.close();
  await rm(dir, { recursive: true });
  expect(judgement).toMatchObject({ verdict: 'infrastructure-error' });
  expect(judgement.detail).toContain('does not answer');
});

test('cleaning up leaves the runs of living processes alone', async () => {
  await removeOrphans();
  const { result } = await run(plan('/', '#fetch', 'blocked', '-'));
  expect(result).toMatchObject({ assertion: { passed: true } });
});

test('the wrong value comes back from the container', async () => {
  const { judgement } = await run(plan('/', '#fetch', 'something else', 'blocked'));
  expect(judgement).toMatchObject({ verdict: 'reproduced' });
});
