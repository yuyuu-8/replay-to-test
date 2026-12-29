import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { BugId } from '@rtt/demo/bugs';
import { DEMO, finish, pointAt, start, test } from './fixtures.ts';
import { connect, startServer } from './server.ts';

// Makes the recordings for the static demo: RTT_DEMO=1 playwright test demo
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

/** Moves and types at the pace of a person: these recordings are there to be watched. */
async function point(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await target.boundingBox())!;
  await page.mouse.move(x + Math.min(width / 2, 60), y + height / 2, { steps: 30 });
  await page.waitForTimeout(500);
}

async function click(page: Page, target: Locator) {
  await expect(target).toBeEnabled();
  await point(page, target);
  await target.click({ position: await inside(target) });
  await page.waitForTimeout(900);
}

/** The spot `point` has moved to, so that the cursor does not jump. */
async function inside(target: Locator) {
  const { width, height } = (await target.boundingBox())!;
  return { x: Math.min(width / 2, 60), y: height / 2 };
}

async function type(page: Page, target: Locator, text: string) {
  await click(page, target);
  await target.press('ControlOrMeta+a');
  await target.pressSequentially(text, { delay: 130 });
  await page.waitForTimeout(700);
}

async function choose(page: Page, label: string, option: string) {
  await click(page, page.getByRole('combobox', { name: label }));
  await click(page, page.getByRole('option', { name: option, exact: true }));
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

const STORIES: Story[] = [
  {
    bug: 'page-not-reset',
    title: 'Filtering from page 3 shows an empty table',
    async steps(page) {
      await click(page, page.getByRole('checkbox', { name: 'Select Northside Auto' }));
      await click(page, button(page, 'Next'));
      await click(page, button(page, 'Next'));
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
      await click(page, page.getByRole('checkbox', { name: 'Select Northside Auto' }));
      await click(page, button(page, 'New deal'));
      await type(page, page.getByLabel('Merchant'), 'River Cafe');
      await choose(page, 'Manager', 'Boris Lee');
      await type(page, page.getByLabel('Amount', { exact: true }), '5000');
      const create = button(page, 'Create');
      await point(page, create);
      await create.dblclick({ position: await inside(create) });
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
      await click(page, button(page, 'Next'));
      await click(page, button(page, 'Previous'));
      const row = page.getByRole('row').filter({ hasText: 'Northside Auto' });
      await click(page, row.getByRole('button', { name: 'Edit' }));
      await type(page, page.getByLabel('Amount', { exact: true }), '47000');
      await click(page, button(page, 'Save'));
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
      await page.waitForTimeout(1_500);
      await story.steps(page);
      // Time to see what went wrong.
      await point(page, story.wrong(page));
      await page.waitForTimeout(2_500);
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
