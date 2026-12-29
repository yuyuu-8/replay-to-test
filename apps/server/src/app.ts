import { EventEmitter } from 'node:events';
import { createReadStream, existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import { buildPlan, compilePlan, journalSchema, PlanError } from '@rtt/core';
import Fastify, { type FastifyInstance } from 'fastify';
import { z, ZodError } from 'zod';
import { protect } from './access.ts';
import { findOutput, type FileStore } from './files.ts';
import type { Recording, Recordings } from './recordings.ts';
import type { Queue } from './worker.ts';

const MB = 1024 * 1024;
const MAX_UPLOAD = 25 * MB;
const MAX_UNPACKED = 120 * MB;

const uploadSchema = z.object({
  journal: journalSchema,
  // rrweb's own format. It is only ever given back to rrweb's player, inside a sandboxed frame.
  events: z
    .array(z.looseObject({ type: z.number(), timestamp: z.number() }))
    .min(2, 'The recording is empty')
    .max(200_000),
});

const webUrl = z.url({ protocol: /^https?$/ });
const originSchema = webUrl.transform((url) => new URL(url).origin);
const siteSchema = z.object({
  origin: originSchema,
  allowed: z.boolean(),
  extraOrigins: z.array(originSchema).max(20).default([]),
});
const processSchema = z.object({ fixedUrl: webUrl.nullable().default(null) });
const commentSchema = z.object({
  atMs: z.number().int().min(0),
  body: z.string().trim().min(1).max(2_000),
});
const idSchema = z.object({ id: z.uuid() });

const FILES: Record<string, string> = {
  'trace.zip': 'application/zip',
  'test-failed-1.png': 'image/png',
  'test-finished-1.png': 'image/png',
};

export interface AppOptions {
  recordings: Recordings;
  files: FileStore;
  queue: Queue;
  key: string;
  hosts?: readonly string[];
  /** Emits a recording's id whenever it changes. */
  changes: EventEmitter;
  webRoot?: string;
}

class NotFound extends Error {}

export function createApp(options: AppOptions): FastifyInstance {
  const { recordings, files, queue, key, changes, webRoot } = options;
  const app = Fastify({
    bodyLimit: MAX_UPLOAD,
    // An open recording page keeps its stream forever and would not let the server stop.
    forceCloseConnections: true,
  });

  protect(app, key, options.hosts ?? ['localhost', '127.0.0.1']);

  app.addHook('onSend', async (_request, reply) => {
    reply.headers({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      // The replayed page may ask for its own images and fonts. Loading them would tell that
      // site, or anyone whose address got into the recording, that it is being watched.
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
        "font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    });
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof ZodError) {
      const [issue] = error.issues;
      return reply.code(400).send({ error: `${issue?.path.join('.')}: ${issue?.message}` });
    }
    if (error instanceof PlanError) return reply.code(422).send({ error: error.message });
    if (error instanceof NotFound) return reply.code(404).send({ error: 'Not found' });
    const code = error.statusCode ?? 500;
    if (code >= 500) console.error(error);
    return reply.code(code).send({ error: code >= 500 ? 'Something went wrong' : error.message });
  });

  // The extension sends gzip; the limit on the unpacked size is what stops a zip bomb.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    async (request: { headers: Record<string, unknown> }, body: Buffer) => {
      if (body.length === 0) return {};
      const packed = request.headers['content-encoding'] === 'gzip';
      try {
        const raw = packed
          ? await promisify(gunzip)(body, { maxOutputLength: MAX_UNPACKED, chunkSize: MB })
          : body;
        return JSON.parse(raw.toString()) as unknown;
      } catch {
        throw Object.assign(new Error('The body cannot be read'), { statusCode: 400 });
      }
    },
  );

  async function find(params: unknown): Promise<Recording> {
    const parsed = idSchema.safeParse(params);
    const recording = parsed.success ? await recordings.get(parsed.data.id) : null;
    if (!recording) throw new NotFound();
    return recording;
  }

  app.post('/api/recordings', async (request, reply) => {
    const { journal, events } = uploadSchema.parse(request.body);
    // Says right away when no test can be made out of this recording.
    const { origin } = buildPlan(journal);
    const id = await recordings.create(journal, new URL(origin).origin);
    await files.put(`${id}/events.json.gz`, await promisify(gzip)(JSON.stringify(events)));
    if ((await recordings.site(origin))?.allowed)
      await queue.add({ recordingId: id, task: 'process' });
    return reply.code(201).send({ id });
  });

  app.get('/api/recordings', () => recordings.list());

  app.get('/api/recordings/:id', async (request) => {
    const recording = await find(request.params);
    const [runs, comments, site] = await Promise.all([
      recordings.runs(recording.id),
      recordings.comments(recording.id),
      recordings.site(recording.origin),
    ]);
    const plan = recording.plan ?? buildPlan(recording.journal);
    return { ...recording, plan, code: compilePlan(plan), runs, comments, site };
  });

  app.get('/api/recordings/:id/events', async (request, reply) => {
    const { id } = await find(request.params);
    const body = await files.get(`${id}/events.json.gz`);
    if (!body) throw new NotFound();
    return reply.header('Content-Encoding', 'gzip').type('application/json').send(body);
  });

  app.post('/api/recordings/:id/process', async (request, reply) => {
    const { id, status } = await find(request.params);
    const { fixedUrl } = processSchema.parse(request.body);
    if (status === 'running' || status === 'queued') return reply.code(409).send({ error: 'Busy' });
    await recordings.setFixedUrl(id, fixedUrl);
    await queue.add({ recordingId: id, task: 'process' });
    return reply.code(202).send({});
  });

  app.post('/api/recordings/:id/verify', async (request, reply) => {
    const { id, plan, judgement } = await find(request.params);
    const { fixedUrl } = processSchema.parse(request.body);
    if (!plan || judgement?.verdict !== 'reproduced') {
      return reply.code(409).send({ error: 'There is no test that shows the bug yet' });
    }
    await recordings.setFixedUrl(id, fixedUrl);
    await queue.add({ recordingId: id, task: 'verify' });
    return reply.code(202).send({});
  });

  app.delete('/api/recordings/:id', async (request, reply) => {
    const { id } = await find(request.params);
    await recordings.delete(id);
    await files.deleteAll(id);
    return reply.code(204).send();
  });

  app.post('/api/recordings/:id/comments', async (request, reply) => {
    const { id } = await find(request.params);
    const { atMs, body } = commentSchema.parse(request.body);
    await recordings.addComment(id, atMs, body);
    changes.emit('changed', id);
    return reply.code(201).send({});
  });

  app.delete('/api/recordings/:id/comments/:comment', async (request, reply) => {
    const { id } = await find(request.params);
    const { comment } = z.object({ comment: z.uuid() }).parse(request.params);
    await recordings.deleteComment(id, comment);
    changes.emit('changed', id);
    return reply.code(204).send();
  });

  app.put('/api/sites', async (request) => {
    const site = siteSchema.parse(request.body);
    await recordings.saveSite(site);
    if (site.allowed) {
      for (const { id } of await recordings.waitingFor(site.origin)) {
        await queue.add({ recordingId: id, task: 'process' });
      }
    }
    return {};
  });

  app.get('/api/runs/:id/:file', async (request, reply) => {
    const { id, file } = z.object({ id: z.uuid(), file: z.string() }).parse(request.params);
    const type = FILES[file];
    const owner = await recordings.runOwner(id);
    if (!type || !owner) throw new NotFound();
    const directory = await files.directory(`${owner.recordingId}/runs/${id}`);
    const path = await findOutput(directory, file);
    if (!path) throw new NotFound();
    return reply.type(type).send(createReadStream(path));
  });

  // Tells the page when to load the recording again. The state itself always comes from the API.
  app.get('/api/recordings/:id/changes', async (request, reply) => {
    const { id } = await find(request.params);
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    reply.raw.write(':ok\n\n');
    const send = (changed: string) => changed === id && reply.raw.write('data: changed\n\n');
    const timer = setInterval(() => reply.raw.write(':\n\n'), 20_000);
    changes.on('changed', send);
    request.raw.on('close', () => {
      clearInterval(timer);
      changes.off('changed', send);
    });
  });

  if (webRoot && existsSync(webRoot)) {
    void app.register(fastifyStatic, { root: webRoot });
    app.setNotFoundHandler((request, reply) => {
      const page = request.method === 'GET' && !/^\/(api|assets)\//.test(request.url);
      return page ? reply.sendFile('index.html') : reply.code(404).send({ error: 'Not found' });
    });
  }
  return app;
}
