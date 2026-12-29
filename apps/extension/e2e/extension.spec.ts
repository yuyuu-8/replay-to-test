import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { buildPlan, compilePlan, journalSchema, judge, type Journal } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import { localExecutor } from '@rtt/runner';

const EXTENSION = fileURLToPath(new URL('../.output/test/chrome-mv3', import.meta.url));
const DATA = fileURLToPath(new URL('../../../packages/runner/.data', import.meta.url));
const DEMO = 'http://localhost:4310';

const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});

async function start(
  context: BrowserContext,
  id: string,
  path: string,
  privacy: 'open' | 'strict',
) {
  const page = await context.newPage();
  await page.goto(DEMO + path);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const tabId = await popup.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((tab) => tab.url === url)!.id!;
  }, page.url());
  await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
  await popup.getByLabel('What may leave the page').selectOption(privacy);
  await page.bringToFront();
  await popup.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.getByRole('button', { name: 'Show the problem' })).toBeVisible();
  return page;
}

async function pointAt(page: Page, x: number, y: number) {
  await page.getByRole('button', { name: 'Show the problem' }).click();
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}

async function finish(context: BrowserContext, page: Page, title: string) {
  await page.getByLabel('Name of the bug').fill(title);
  const [review] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Continue' }).click(),
  ]);
  const [download] = await Promise.all([
    review.waitForEvent('download'),
    review.getByRole('button', { name: 'Save as a file' }).click(),
  ]);
  const raw = await readFile(await download.path(), 'utf8');
  const file = JSON.parse(raw) as { journal: Journal; events: { type: number }[] };
  return { raw, review, events: file.events, journal: journalSchema.parse(file.journal) };
}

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
  const { journal, events, review } = await finish(context, page, 'Create stays disabled');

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
  const { journal, events } = await finish(context, page, 'The switch is not saved');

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
  const { raw, journal } = await finish(context, page, 'Privacy check');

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
