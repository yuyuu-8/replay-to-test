import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { journalSchema, judge, type Journal, type Plan } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import {
  finishSession,
  pageOpened,
  putStep,
  removeStep,
  startSession,
  toAssertion,
  type Observation,
} from '@rtt/recorder';
import { build } from 'esbuild';
import { localExecutor, type RunJob } from '../src/index.ts';
import { FINDINGS } from './findings.ts';

export const BASE = 'http://localhost:4310';
const JOBS = fileURLToPath(new URL('../.data', import.meta.url));

let script = '';
async function prepare() {
  if (script) return;
  const entryPoints = [fileURLToPath(new URL('./harness.ts', import.meta.url))];
  const output = await build({ entryPoints, bundle: true, write: false, format: 'iife' });
  script = output.outputFiles[0]!.text;
}

export async function record(
  page: Page,
  bug: BugId,
  /** What the tester did before getting to the point. */
  detour?: (page: Page) => Promise<void>,
): Promise<Journal> {
  await prepare();
  let session = startSession(Date.now());
  await page.exposeFunction('rttPut', (step: never) => {
    session = putStep(session, step, Date.now());
  });
  await page.exposeFunction('rttRemove', (id: string) => {
    session = removeStep(session, id);
  });
  await page.exposeFunction('rttPage', (opened: never) => {
    session = pageOpened(session, opened, Date.now());
  });
  await page.addInitScript(script);

  await page.goto(`/?bugs=${bug}`);
  await detour?.(page);
  await SCENARIOS[bug].steps(page);

  const { element, expectation, row } = FINDINGS[bug];
  const seen: Observation = await element(page).evaluate((node) =>
    window.rttObserve(node as Element),
  );
  const assertion = toAssertion(seen, expectation, row);
  const viewport = page.viewportSize()!;
  return journalSchema.parse(
    finishSession(session, { title: bug, viewport, assertion }, Date.now()),
  );
}

export async function run(plan: Plan, options: Pick<RunJob, 'watch' | 'quick'> = {}) {
  await mkdir(JOBS, { recursive: true });
  const dir = await mkdtemp(join(JOBS, 'run-'));
  const result = await localExecutor({ plan, baseUrl: BASE, dir, ...options });
  await rm(dir, { recursive: true });
  return { ...judge(plan, result), ...(result.seen ? { seen: result.seen } : {}) };
}

export function withoutBug(plan: Plan): Plan {
  const [first, ...rest] = plan.steps;
  if (first?.kind !== 'goto') throw new Error('No first page');
  return { ...plan, steps: [{ ...first, path: '/' }, ...rest] };
}
