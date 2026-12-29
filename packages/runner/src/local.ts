import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from './exec.ts';
import { readJob, writeJob } from './job.ts';
import type { Executor } from './types.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(ROOT, 'runtime');

/** Runs the test on this machine, without isolation. For development and our own demo only. */
export const localExecutor: Executor = async (job) => {
  const support = relative(join(job.dir, 'in'), join(RUNTIME, 'support.ts'));
  const { input, output } = await writeJob(job, support);
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const args = [cli, 'test', '--config', join(RUNTIME, 'playwright.config.ts')];
  const run = await exec(process.execPath, args, {
    cwd: ROOT,
    // Nothing from our own environment gets through: it may hold keys.
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      RTT_IN: input,
      RTT_OUT: output,
      RTT_BASE_URL: job.baseUrl,
      ...(job.quick ? { RTT_QUICK: '1' } : {}),
    },
    timeoutMs: job.timeoutMs ?? 90_000,
  });
  return readJob(job, output, run);
};
