import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compilePlan, type RunResult } from '@rtt/core';
import type { ExecResult } from './exec.ts';
import { readReport } from './result.ts';
import type { RunJob } from './types.ts';

const MAX_REPORT = 5_000_000;

export async function writeJob({ plan, dir, watch = false }: RunJob, support: string) {
  const input = join(dir, 'in');
  const output = join(dir, 'out');
  await mkdir(input, { recursive: true });
  await mkdir(output, { recursive: true });
  await writeFile(join(input, 'bug.spec.ts'), compilePlan(plan, { from: support, watch }));
  return { input, output };
}

export async function readJob(
  { plan }: RunJob,
  output: string,
  run: ExecResult,
): Promise<RunResult> {
  const failed = (reason: string): RunResult => ({ infrastructureError: reason, steps: [] });
  if (run.timedOut) return failed('The run took too long and was stopped');
  const file = join(output, 'result.json');
  try {
    // A symlink from the container would point at a file of ours.
    const { size, isFile } = await lstat(file).then((s) => ({ size: s.size, isFile: s.isFile() }));
    if (!isFile || size > MAX_REPORT) return failed('The run left an unusable report');
    return readReport(plan, await readFile(file, 'utf8'));
  } catch {
    return failed(run.output.trim().slice(-2_000) || 'The run left no report');
  }
}
