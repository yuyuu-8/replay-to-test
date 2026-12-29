import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { combine, judge, type Judgement, type Plan } from '@rtt/core';
import { processRecording, type Advisor } from '@rtt/pipeline';
import { localExecutor, openDockerSession, type Executor } from '@rtt/runner';
import { fromPglite, PgBoss } from 'pg-boss';
import type { Db } from './db.ts';
import type { FileStore } from './files.ts';
import type { Recording, Recordings } from './recordings.ts';

const QUEUE = 'recordings';
const RETRIES = 1;

export interface Job {
  recordingId: string;
  /** `verify`: only run the finished test again, to see whether the bug is gone. */
  task: 'process' | 'verify';
}

export interface Queue {
  add(job: Job): Promise<void>;
  stop(): Promise<void>;
}

export interface RunnerSession {
  run: Executor;
  close: () => Promise<void>;
}

export type OpenRunner = (origins: readonly string[]) => Promise<RunnerSession>;

export const dockerRunner: OpenRunner = openDockerSession;
export const localRunner: OpenRunner = async () => ({ run: localExecutor, close: async () => {} });

export interface WorkerOptions {
  db: Db;
  databaseUrl?: string;
  recordings: Recordings;
  files: FileStore;
  openRunner: OpenRunner;
  advisor?: Advisor;
  /** Called after every visible change of a recording. */
  changed: (recordingId: string) => void;
  parallel: number;
}

/** The fixed version usually lives at another address, sometimes under another path. */
export function openAt(plan: Plan, url: string): { plan: Plan; baseUrl: string } {
  const { origin, pathname, search, hash } = new URL(url);
  const [first, ...rest] = plan.steps;
  if (first?.kind !== 'goto') throw new Error('The plan does not start with a page');
  return {
    plan: { ...plan, steps: [{ ...first, path: pathname + search + hash }, ...rest] },
    baseUrl: origin,
  };
}

export async function handle(job: Job, options: WorkerOptions): Promise<void> {
  const { recordings, files, openRunner, advisor, changed, parallel } = options;
  const recording = await recordings.get(job.recordingId);
  if (!recording) return;
  const { id, origin, fixedUrl } = recording;
  const site = await recordings.site(origin);
  if (!site?.allowed) {
    await recordings.setStatus(id, 'waiting');
    return changed(id);
  }

  const origins = [origin, ...site.extraOrigins, ...(fixedUrl ? [new URL(fixedUrl).origin] : [])];
  const session = await openRunner([...new Set(origins)]);

  const run = async (plan: Plan, stage: string, fixedVersion = false): Promise<Judgement> => {
    const runId = randomUUID();
    const dir = await files.directory(`${id}/runs/${runId}`);
    const target = fixedVersion && fixedUrl ? openAt(plan, fixedUrl) : { plan, baseUrl: origin };
    const started = Date.now();
    const result = await session.run({ ...target, dir, quick: stage === 'shorten' });
    const judgement = judge(plan, result);
    // Dozens of attempts to drop a step would fill the disk with traces nobody opens.
    const hasFiles = stage !== 'shorten';
    if (!hasFiles) await rm(dir, { recursive: true, force: true });
    await recordings.addRun(runId, id, {
      stage,
      fixedVersion,
      plan,
      judgement,
      result,
      hasFiles,
      durationMs: Date.now() - started,
    });
    changed(id);
    return judgement;
  };

  const watch = async (plan: Plan) => {
    const dir = await files.directory(`${id}/runs/${randomUUID()}`);
    const result = await session.run({ plan, baseUrl: origin, dir, watch: true, quick: true });
    await rm(dir, { recursive: true, force: true });
    return result.seen;
  };

  try {
    if (job.task === 'verify') await verify(recording, run, options);
    else {
      await recordings.clearRuns(id);
      await files.deleteAll(`${id}/runs`);
      let saved = Promise.resolve();
      const result = await processRecording({
        journal: recording.journal,
        run,
        watch,
        ...(fixedUrl ? { runFixed: (plan, stage) => run(plan, stage, true) } : {}),
        ...(advisor ? { advisor } : {}),
        parallel,
        onStage: (stage) => {
          saved = saved.then(() => recordings.setStatus(id, 'running', stage));
          void saved.then(() => changed(id));
        },
      });
      await saved;
      if (result.judgement.verdict === 'infrastructure-error') {
        throw new Error(result.judgement.detail ?? 'The test could not be started');
      }
      await recordings.saveResult(id, result);
    }
  } finally {
    await session.close();
    changed(id);
  }
}

async function verify(
  { id, plan, fixedUrl }: Recording,
  run: (plan: Plan, stage: string, fixedVersion?: boolean) => Promise<Judgement>,
  { recordings }: WorkerOptions,
) {
  if (!plan) return;
  await recordings.setStatus(id, 'running', 'confirm');
  const runs = [1, 2, 3].map(() => run(plan, 'confirm', fixedUrl !== null));
  const judgement = combine(await Promise.all(runs));
  if (judgement.verdict === 'infrastructure-error') {
    throw new Error(judgement.detail ?? 'The test could not be started');
  }
  if (judgement.verdict === 'not-reproduced') await recordings.setConfirmed(id);
  await recordings.setStatus(id, 'done');
}

export async function startQueue(options: WorkerOptions): Promise<Queue> {
  const { db, databaseUrl, recordings, changed } = options;
  const boss = new PgBoss(
    db.embedded ? { db: fromPglite(db.embedded) } : { connectionString: databaseUrl! },
  );
  boss.on('error', (error) => console.error('Queue:', error.message));
  await boss.start();
  await boss.createQueue(QUEUE, {
    // One waiting and one active job per recording. With `exclusive` a check asked for while the
    // previous job is still closing its containers would be dropped without a word.
    policy: 'stately',
    // For Docker or the site being away. A failing test is a result, not a reason to retry.
    retryLimit: RETRIES,
    retryDelay: 5,
    expireInSeconds: 60 * 60,
    heartbeatSeconds: 30,
  });
  await boss.work<Job>(
    QUEUE,
    { includeMetadata: true, pollingIntervalSeconds: 0.5 },
    async ([job]) => {
      if (!job) return;
      const { recordingId } = job.data;
      try {
        await handle(job.data, options);
      } catch (error) {
        const last = job.retryCount >= RETRIES;
        const message = error instanceof Error ? error.message : String(error);
        await recordings.setStatus(recordingId, last ? 'error' : 'queued', null, message);
        changed(recordingId);
        throw error;
      }
    },
  );
  return {
    async add(job) {
      await recordings.setStatus(job.recordingId, 'queued');
      await boss.send(QUEUE, job, { singletonKey: job.recordingId });
      changed(job.recordingId);
    },
    stop: () => boss.stop({ graceful: true, timeout: 5_000 }),
  };
}
