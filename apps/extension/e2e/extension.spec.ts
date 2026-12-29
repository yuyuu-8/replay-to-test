import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { buildPlan, compilePlan, judge, type Journal } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import { localExecutor } from '@rtt/runner';
import { DEMO, finish, pointAt, saved, start, test } from './fixtures.ts';

const DATA = fileURLToPath(new URL('../../../packages/runner/.data', import.meta.url));

async function verdict(journal: Journal) {
  await mkdir(DATA, { recursive: true });
  const dir = await mkdtemp(join(DATA, 'ext-'));
  const plan = buildPlan(journal);
  const judgement = judge(plan, await localExecutor({ plan, baseUrl: DEMO, dir }));
  await rm(dir, { recursive: true });
  return { judgement, code: compilePlan(plan) };
}

async function centre(page: Page, bug: BugId) {
  const target =
    bug === 'save-stuck'
      ? page.getByRole('button', { name: 'Create' })
      : page.getByLabel('Email notifications');
  const { x, y, width, height } = (await target.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
}

test('a disabled button is recorded and reproduced', async ({ context, extensionId }) => {
  const page = await start(context, extensionId, '/?bugs=save-stuck', 'open');
  await SCENARIOS['save-stuck'].steps(page);
  await pointAt(page, ...(await centre(page, 'save-stuck')));
  await page.getByLabel('It should be enabled').check();
  const review = await finish(context, page, 'Create stays disabled');
  const { journal, events } = await saved(review);

  await expect(review.getByRole('listitem').last()).toHaveText('Expect it to be enabled');
  expect(events.filter((event) => event.type === 2)).toHaveLength(1);
  const { judgement, code } = await verdict(journal);
  expect(judgement, code).toMatchObject({ verdict: 'reproduced' });
});

test('a recording survives page loads and a stopped worker', async ({ context, extensionId }) => {
  const page = await start(context, extensionId, '/?bugs=settings-not-saved', 'open');
  const nav = (name: string) => page.getByRole('link', { name }).click();
  await nav('Settings');
  await page.getByLabel('Email notifications').check();

  // Chrome does the same on its own after 30 idle seconds.
  const inspector = await context.newPage();
  await inspector.goto('chrome://serviceworker-internals');
  const cdp = await context.newCDPSession(inspector);
  const { targetInfos } = await cdp.send('Target.getTargets');
  const worker = targetInfos.find((info) => info.type === 'service_worker')!;
  await cdp.send('Target.closeTarget', { targetId: worker.targetId });
  await inspector.close();

  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await nav('Deals');
  await nav('Settings');
  await pointAt(page, ...(await centre(page, 'settings-not-saved')));
  await page.getByLabel('It should be checked').check();
  const { journal, events } = await saved(await finish(context, page, 'The switch is not saved'));

  expect(events.filter((event) => event.type === 2)).toHaveLength(4);
  const { judgement, code } = await verdict(journal);
  expect(judgement, code).toMatchObject({ verdict: 'reproduced' });
});

test('strict mode keeps data in the page', async ({ context, extensionId }) => {
  const page = await start(context, extensionId, '/?client=canary-url-771', 'strict');
  await page.getByRole('row').nth(1).getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Merchant').fill('Canary Holdings');
  await page.getByLabel('Note').fill('SSN 078-05-1120, canary@example.com');
  await page.getByLabel('Amount', { exact: true }).fill('48213');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: 'Canary Holdings', exact: true })).toBeVisible();
  // Data the page itself puts into places that are easy to forget.
  await page.evaluate(() => {
    document.title = 'Canary title';
    const node = document.createElement('div');
    node.title = 'canary-tooltip';
    node.dataset.client = 'canary-data';
    node.setAttribute('aria-label', 'canary-aria');
    node.textContent = 'canary-text';
    document.body.append(node);
  });
  const box = (await page.getByRole('button', { name: 'New deal' }).boundingBox())!;
  await pointAt(page, box.x + 10, box.y + 10);
  await page.getByLabel('It should be disabled').check();
  const { raw, journal } = await saved(await finish(context, page, 'Privacy check'));

  const leaks = [...raw.matchAll(/.{0,120}canary.{0,40}/gi)].map(([text]) => text);
  expect(leaks).toEqual([]);
  for (const secret of ['078-05', '1120', '48213', '48,213', 'Blue Harbor']) {
    expect(raw, secret).not.toContain(secret);
  }
  // The interface itself is still readable.
  expect(raw).toContain('New deal');
  const fills = journal.steps.filter((step) => step.kind === 'fill');
  expect(fills.map((step) => 'shape' in step.value && step.value.shape)).toContain('99,999');
});
