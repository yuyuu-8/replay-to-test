import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  buildPlan,
  compilePlan,
  judge,
  journalSchema,
  withRecordedTiming,
  type Journal,
  type Plan,
} from '@rtt/core';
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
import { localExecutor } from '../src/index.ts';
import { FINDINGS } from './findings.ts';

const BASE = 'http://localhost:4310';
const JOBS = fileURLToPath(new URL('../.data', import.meta.url));

let script: string;
test.beforeAll(async () => {
  const entryPoints = [fileURLToPath(new URL('./harness.ts', import.meta.url))];
  const output = await build({ entryPoints, bundle: true, write: false, format: 'iife' });
  script = output.outputFiles[0]!.text;
});

async function record(page: Page, bug: BugId): Promise<Journal> {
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

async function run(plan: Plan) {
  await mkdir(JOBS, { recursive: true });
  const dir = await mkdtemp(join(JOBS, 'run-'));
  const judgement = judge(plan, await localExecutor({ plan, baseUrl: BASE, dir }));
  await rm(dir, { recursive: true });
  return judgement;
}

function withoutBug(plan: Plan): Plan {
  const [first, ...rest] = plan.steps;
  if (first?.kind !== 'goto') throw new Error('No first page');
  return { ...plan, steps: [{ ...first, path: '/' }, ...rest] };
}

for (const bug of Object.keys(SCENARIOS) as BugId[]) {
  test(`${bug}: the generated test fails with the bug and passes without it`, async ({
    page,
  }, info) => {
    const journal = await record(page, bug);
    let plan = buildPlan(journal);
    // The two runs do not depend on each other.
    let [withBug, control] = await Promise.all([run(plan), run(withoutBug(plan))]);
    if (withBug.verdict === 'not-reproduced') {
      info.annotations.push({ type: 'timing', description: 'needed the recorded timing' });
      plan = withRecordedTiming(plan, journal);
      [withBug, control] = await Promise.all([run(plan), run(withoutBug(plan))]);
    }
    await info.attach('journal', { body: JSON.stringify(journal, null, 2) });
    const code = compilePlan(plan);
    expect(withBug, code).toMatchObject({ verdict: 'reproduced' });
    expect(control, code).toMatchObject({ verdict: 'not-reproduced' });
  });
}
