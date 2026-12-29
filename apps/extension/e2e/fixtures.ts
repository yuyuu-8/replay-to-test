import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { journalSchema, type Journal } from '@rtt/core';

const EXTENSION = fileURLToPath(new URL('../.output/test/chrome-mv3', import.meta.url));
export const DEMO = 'http://localhost:4310';

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      // For recordings that are meant to be watched.
      ...(process.env.RTT_SLOW ? { slowMo: Number(process.env.RTT_SLOW) } : {}),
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

export async function start(
  context: BrowserContext,
  id: string,
  path: string,
  privacy: 'open' | 'strict',
) {
  const page = await context.newPage();
  await page.goto(new URL(path, DEMO).href);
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

export async function pointAt(page: Page, x: number, y: number) {
  await page.getByRole('button', { name: 'Show the problem' }).click();
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
}

export async function finish(context: BrowserContext, page: Page, title: string) {
  await page.getByLabel('Name of the bug').fill(title);
  const [review] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: 'Continue' }).click(),
  ]);
  return review;
}

export async function saved(review: Page) {
  const [download] = await Promise.all([
    review.waitForEvent('download'),
    review.getByRole('button', { name: 'Save as a file' }).click(),
  ]);
  const raw = await readFile(await download.path(), 'utf8');
  const file = JSON.parse(raw) as { journal: Journal; events: { type: number }[] };
  return { raw, events: file.events, journal: journalSchema.parse(file.journal) };
}
