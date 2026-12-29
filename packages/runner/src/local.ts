import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilePlan, type RunResult } from '@rtt/core';
import { readReport } from './result.ts';
import type { Executor } from './types.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(ROOT, 'runtime');

/** Runs the test on this machine, without isolation. For development and our own demo only. */
export const localExecutor: Executor = async ({ plan, baseUrl, dir, timeoutMs = 90_000 }) => {
  const input = join(dir, 'in');
  const output = join(dir, 'out');
  await mkdir(input, { recursive: true });
  await mkdir(output, { recursive: true });
  const from = relative(input, join(RUNTIME, 'support.ts'));
  await writeFile(join(input, 'bug.spec.ts'), compilePlan(plan, { from }));

  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const log = await new Promise<string>((resolve) => {
    const child = spawn(
      process.execPath,
      [cli, 'test', '--config', join(RUNTIME, 'playwright.config.ts')],
      {
        cwd: ROOT,
        // Nothing from our own environment gets through: it may hold keys.
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          RTT_IN: input,
          RTT_OUT: output,
          RTT_BASE_URL: baseUrl,
        },
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
      },
    );
    let text = '';
    const collect = (chunk: Buffer) => (text = (text + chunk.toString()).slice(-20_000));
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => resolve(String(error)));
    child.on('close', () => resolve(text));
  });

  const failed = (reason: string): RunResult => ({ infrastructureError: reason, steps: [] });
  try {
    return readReport(plan, await readFile(join(output, 'result.json'), 'utf8'));
  } catch {
    return failed(log.trim().slice(-2_000) || 'The run left no report');
  }
};
