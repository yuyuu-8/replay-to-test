import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { journalSchema, judge, type Journal, type Plan } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import {
  finishSession,
  pageOpened,
  putStep,
  removeStep,
  startSession,
  type Expectation,
  type PrivacyMode,
} from '@rtt/recorder';
import { build } from 'esbuild';
import { localExecutor, type RunJob } from '../src/index.ts';
import { FINDINGS } from './findings.ts';

const JOBS = fileURLToPath(new URL('../.data', import.meta.url));

let script = '';
async function prepare() {
  if (script) return;
  const entryPoints = [fileURLToPath(new URL('./harness.ts', import.meta.url))];
  const output = await build({ entryPoints, bundle: true, write: false, format: 'iife' });
  script = output.outputFiles[0]!.text;
}

export interface Story {
  title: string;
  url: string;
  steps: (page: Page) => Promise<void>;
  /** The element the tester points at while the bug is on the screen. */
  element: (page: Page) => Locator;
  expectation: Expectation;
  row?: 'position';
  privacy?: PrivacyMode;
}

export async function recordStory(page: Page, story: Story): Promise<Journal> {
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
  await page.addInitScript(`window.rttPrivacy = '${story.privacy ?? 'open'}';`);
  await page.addInitScript(script);

  await page.goto(story.url);
  await story.steps(page);

  // Nobody points at a problem in the same frame it shows up in.
  await page.waitForTimeout(300);
  await page.evaluate(() => window.rttStop());
  const { expectation, row } = story;
  const assertion = await story
    .element(page)
    .evaluate((node, [wanted, by]) => window.rttAssert(node as Element, wanted, by), [
      expectation,
      row,
    ] as const);
  const viewport = page.viewportSize()!;
  const { timeZone: timezone } = Intl.DateTimeFormat().resolvedOptions();
  return journalSchema.parse(
    finishSession(session, { title: story.title, viewport, timezone, assertion }, Date.now()),
  );
}

export function record(
  page: Page,
  bug: BugId,
  /** What the tester did before getting to the point. */
  detour?: (page: Page) => Promise<void>,
): Promise<Journal> {
  const steps = async (page: Page) => {
    await detour?.(page);
    await SCENARIOS[bug].steps(page);
  };
  return recordStory(page, { title: bug, url: `/?bugs=${bug}`, steps, ...FINDINGS[bug] });
}

export async function run(plan: Plan, options: Pick<RunJob, 'watch' | 'quick'> = {}) {
  await mkdir(JOBS, { recursive: true });
  const dir = await mkdtemp(join(JOBS, 'run-'));
  const result = await localExecutor({ plan, baseUrl: plan.origin, dir, ...options });
  await rm(dir, { recursive: true });
  return { ...judge(plan, result), ...(result.seen ? { seen: result.seen } : {}) };
}

export function withoutBug(plan: Plan): Plan {
  const [first, ...rest] = plan.steps;
  if (first?.kind !== 'goto') throw new Error('No first page');
  return { ...plan, steps: [{ ...first, path: '/' }, ...rest] };
}
