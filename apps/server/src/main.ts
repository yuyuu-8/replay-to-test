import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatAdvisor } from '@rtt/pipeline';
import { removeOrphans } from '@rtt/runner';
import { readOrCreateKey } from './access.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { diskStore } from './files.ts';
import { Recordings } from './recordings.ts';
import { dockerRunner, localRunner, startQueue } from './worker.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const { env } = process;
const data = env.RTT_DATA ?? join(root, '.data');
const port = Number(env.PORT ?? 4300);
const inDocker = env.RTT_RUNNER !== 'local';

const key = await readOrCreateKey(join(data, 'key'));
const db = await openDb(env.DATABASE_URL || undefined, join(data, 'db'));
const recordings = new Recordings(db);
const files = diskStore(join(data, 'files'));
const changes = new EventEmitter().setMaxListeners(0);

if (inDocker) {
  await removeOrphans().catch((error: Error) => {
    console.warn(`Docker is not available, tests will not run: ${error.message}`);
  });
} else {
  console.warn('RTT_RUNNER=local: tests run on this machine without isolation.');
}

const queue = await startQueue({
  db,
  ...(env.DATABASE_URL ? { databaseUrl: env.DATABASE_URL } : {}),
  recordings,
  files,
  openRunner: inDocker ? dockerRunner : localRunner,
  ...(env.LLM_BASE_URL && env.LLM_MODEL
    ? {
        advisor: chatAdvisor({
          baseUrl: env.LLM_BASE_URL,
          model: env.LLM_MODEL,
          ...(env.LLM_API_KEY ? { apiKey: env.LLM_API_KEY } : {}),
        }),
      }
    : {}),
  changed: (id) => changes.emit('changed', id),
  parallel: Number(env.RTT_PARALLEL ?? 2),
});

const app = createApp({
  recordings,
  files,
  queue,
  key,
  changes,
  webRoot: join(root, 'apps/web/dist'),
});
await app.listen({ port, host: '127.0.0.1' });
console.log(`Open http://localhost:${port}/login?key=${key}`);
console.log(`Access key for the extension: ${key}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app
      .close()
      .then(() => queue.stop())
      .then(() => db.close())
      .finally(() => process.exit(0));
  });
}
