import { join } from 'node:path';
import { expect } from '@playwright/test';
import { DEMO, finish, pointAt, start, test } from './fixtures.ts';
import { connect, startServer, type Server } from './server.ts';

test.skip(!process.env.RTT_DOCKER, 'Set RTT_DOCKER=1 to run tests that need Docker');

let server: Server;
test.beforeAll(async () => {
  server = await startServer(4390);
});
test.afterAll(() => server.stop());

test('from a bug on the page to a test that proves the fix', async ({ context, extensionId }) => {
  test.setTimeout(180_000);
  const settings = await connect(context, extensionId, server);
  await expect(settings.getByText('No recordings yet')).toBeVisible();

  const page = await start(context, extensionId, '/?bugs=chip-stays', 'open');
  // A detour that has nothing to do with the bug.
  await page.getByRole('button', { name: 'New deal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('checkbox', { name: 'Select all' }).check();
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Funded' }).click();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  const chip = (await page.getByText('Status: Funded').boundingBox())!;
  await pointAt(page, chip.x + 20, chip.y + 10);
  await page.getByLabel('It should not be here').check();

  const review = await finish(context, page, 'The status chip stays after clearing the filter');
  await review.getByRole('button', { name: 'Send' }).click();
  await expect(review.getByRole('heading', { name: /Run tests against/ })).toBeVisible();
  await review.getByRole('button', { name: 'Allow and run' }).click();
  await expect(review.getByText('Bug reproduced').first()).toBeVisible({ timeout: 120_000 });

  const code = review.locator('.code');
  await expect(code).toContainText("getByRole('button', { name: 'Clear filters', exact: true })");
  await expect(code).not.toContainText('New deal');
  await expect(code).not.toContainText('Select all');

  await expect(review.locator('.screen iframe')).toBeVisible();
  await review.getByRole('button', { name: 'Click option “Funded”', exact: true }).click();
  await review.getByPlaceholder(/Comment at/).fill('Here the filter works');
  await review.getByRole('button', { name: 'Add' }).click();
  await expect(review.getByText('Here the filter works')).toBeVisible();

  await review.getByLabel(/Address of a version without the bug/).fill(`${DEMO}/`);
  await review.getByRole('button', { name: 'Is it fixed?' }).click();
  await expect(review.getByText('Confirmed by a fix')).toBeVisible({ timeout: 60_000 });

  await review.setViewportSize({ width: 1400, height: 1000 });
  await review.getByText(/^All runs/).click();
  await test.info().attach('report', {
    body: await review.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  const shots = process.env.RTT_SHOTS;
  if (shots) await review.screenshot({ path: join(shots, 'report.png'), fullPage: true });
});
