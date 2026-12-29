import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type { BugId } from '@rtt/demo/bugs';
import { DEMO, finish, pointAt, start, test } from './fixtures.ts';
import { connect, startServer } from './server.ts';

// Makes the recordings for the static demo: RTT_DEMO=1 RTT_SLOW=250 playwright test demo
test.skip(!process.env.RTT_DEMO, 'Set RTT_DEMO=1 to record the demo again');

const OUT = fileURLToPath(new URL('../../web/public-demo/demo', import.meta.url));

interface Story {
  bug: BugId;
  title: string;
  steps: (page: Page) => Promise<void>;
  wrong: (page: Page) => ReturnType<Page['locator']>;
  expectation: (page: Page) => Promise<void>;
  comment: string;
}

const choose = async (page: Page, label: string, option: string) => {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
};

const STORIES: Story[] = [
  {
    bug: 'page-not-reset',
    title: 'Filtering from page 3 shows an empty table',
    async steps(page) {
      await page.getByRole('button', { name: 'New deal' }).click();
      await page.getByLabel('Merchant').fill('Test');
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('button', { name: 'Next' }).click();
      await page.getByRole('button', { name: 'Next' }).click();
      await choose(page, 'Status', 'In review');
    },
    wrong: (page) => page.getByText('No deals found'),
    expectation: (page) => page.getByLabel('It should not be here').check(),
    comment: 'Three deals match, but the table still shows page 3 of 1',
  },
  {
    bug: 'double-create',
    title: 'A double click on Create adds the deal twice',
    async steps(page) {
      await page
        .getByRole('checkbox', { name: 'Select Golden Wok' })
        .or(page.getByRole('checkbox', { name: 'Select Northside Auto' }))
        .first()
        .check();
      await page.getByRole('button', { name: 'New deal' }).click();
      await page.getByLabel('Merchant').fill('River Cafe');
      await choose(page, 'Manager', 'Boris Lee');
      await page.getByLabel('Amount', { exact: true }).fill('5000');
      await page.getByRole('button', { name: 'Create' }).dblclick();
      await expect(page.getByRole('dialog')).toBeHidden();
    },
    wrong: (page) => page.getByText('14 deals'),
    expectation: (page) =>
      page.getByRole('textbox', { name: 'The text should be' }).fill('13 deals'),
    comment: 'River Cafe is here twice',
  },
  {
    bug: 'row-not-refreshed',
    title: 'The amount is not updated after saving',
    async steps(page) {
      await page.getByRole('button', { name: 'Next' }).click();
      await page.getByRole('button', { name: 'Previous' }).click();
      const row = page.getByRole('row').filter({ hasText: 'Northside Auto' });
      await row.getByRole('button', { name: 'Edit' }).click();
      await page.getByLabel('Amount', { exact: true }).fill('47000');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
    },
    wrong: (page) =>
      page.getByRole('row').filter({ hasText: 'Northside Auto' }).getByRole('cell').nth(4),
    expectation: (page) =>
      page.getByRole('textbox', { name: 'The text should be' }).fill('$47,000'),
    comment: 'Reloading the page shows the new amount',
  },
];

test.describe.configure({ mode: 'parallel' });
test.beforeAll(() => mkdir(OUT, { recursive: true }));

STORIES.forEach((story, index) => {
  test(story.bug, async ({ context, extensionId }) => {
    test.setTimeout(400_000);
    const server = await startServer(4391 + index);
    try {
      const own = await connect(context, extensionId, server);
      const page = await start(context, extensionId, `/?bugs=${story.bug}`, 'open');
      await story.steps(page);
      const box = (await story.wrong(page).boundingBox())!;
      await pointAt(page, box.x + box.width / 2, box.y + box.height / 2);
      await story.expectation(page);
      const review = await finish(context, page, story.title);
      await review.getByRole('button', { name: 'Send' }).click();
      await review.waitForURL(/\/recordings\//);
      const id = new URL(review.url()).pathname.split('/').at(-1)!;

      const { journal } = await own.evaluate(
        async (path) => (await fetch(path)).json() as Promise<{ journal: { assertedAt: number } }>,
        `/api/recordings/${id}`,
      );
      await own.evaluate(
        async ({ id, origin, fixedUrl, comment }) => {
          const post = (path: string, body: object, method = 'POST') =>
            fetch(`/api${path}`, {
              method,
              body: JSON.stringify(body),
              headers: { 'Content-Type': 'application/json' },
            });
          await post(`/recordings/${id}/comments`, comment);
          // The first build knows the fixed version from the start.
          await post(`/recordings/${id}/process`, { fixedUrl });
          await post('/sites', { origin, allowed: true }, 'PUT');
        },
        {
          id,
          origin: DEMO,
          fixedUrl: `${DEMO}/`,
          comment: { atMs: Math.round(journal.assertedAt), body: story.comment },
        },
      );
      await expect(review.getByText('Confirmed by a fix')).toBeVisible({ timeout: 300_000 });

      const load = (path: string) =>
        own.evaluate(async (url) => (await fetch(url)).json() as Promise<unknown>, path);
      const save = (name: string, body: unknown) =>
        writeFile(join(OUT, name), JSON.stringify(body));
      // Names instead of random ids keep links and diffs stable.
      const rename = (value: unknown) =>
        JSON.parse(JSON.stringify(value).replaceAll(id, story.bug)) as unknown;
      await save(`${story.bug}.json`, rename(await load(`/api/recordings/${id}`)));
      await save(`${story.bug}.events.json`, await load(`/api/recordings/${id}/events`));
      const [item] = rename(await load('/api/recordings')) as unknown[];
      await save(`item-${index}.json`, item);
    } finally {
      await server.stop();
    }
  });
});

test.afterAll(async () => {
  const files = STORIES.map((_, index) => join(OUT, `item-${index}.json`));
  const items = await Promise.all(files.map((file) => readFile(file, 'utf8').catch(() => null)));
  if (items.some((item) => item === null)) return;
  await writeFile(join(OUT, 'list.json'), `[${items.join(',')}]`);
  await Promise.all(files.map((file) => rm(file, { force: true })));
});
