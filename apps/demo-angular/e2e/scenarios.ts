import { expect, type Locator, type Page } from '@playwright/test';
import type { BugId } from '../src/app/bugs';

export interface Scenario {
  /** What the tester does with the mouse and the keyboard. */
  steps: (page: Page) => Promise<void>;
  /** The element the tester points at while the bug is on the screen. */
  wrong: (page: Page) => Locator;
  expectation:
    { check: 'text' | 'value'; expected: string } | { check: 'hidden' | 'enabled' | 'checked' };
  row?: 'position';
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });

const cell = (page: Page, name: string, column: number) =>
  row(page, name).getByRole('cell').nth(column);

async function settled(page: Page) {
  // The spinner is drawn a few frames after the click. Without a wait "no spinner" is true at once.
  await page.evaluate(async () => {
    for (let frame = 0; frame < 5; frame += 1) await new Promise(requestAnimationFrame);
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
}

async function edit(page: Page, name: string) {
  await row(page, name).getByText('Edit').click();
  // The window takes the focus when it has opened, which closes a calendar opened too early.
  await expect(page.locator('nz-modal-container:focus-within')).toBeVisible();
}

const field = (page: Page, caption: string) =>
  page.locator('.field').filter({ has: page.getByText(caption, { exact: true }) });

const option = (page: Page, name: string) => page.locator('nz-option-item', { hasText: name });

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.ant-modal-title')).toBeHidden();
  await settled(page);
}

/** The menu opens when the mouse is over "More", nobody clicks it. */
async function menu(page: Page, name: string, item: string) {
  await row(page, name).getByText('More').hover();
  await page.getByText(item, { exact: true }).click();
}

const today = new Date();
export const DUE_DAY = 17;
const month = today.toLocaleString('en-US', { month: 'short' });

export const SCENARIOS: Record<BugId, Scenario> = {
  'page-not-reset': {
    steps: async (page) => {
      await page.getByRole('button', { name: 'Next Page' }).click();
      await settled(page);
      await page.getByRole('button', { name: 'Next Page' }).click();
      await settled(page);
      await page.locator('nz-select.status').click();
      await option(page, 'In repair').click();
      await settled(page);
    },
    wrong: (page) => page.getByText('No orders found'),
    expectation: { check: 'hidden' },
  },
  'due-date-shifted': {
    steps: async (page) => {
      await edit(page, 'Tom Becker');
      await page.locator('nz-date-picker').click();
      await page.locator('td.ant-picker-cell-in-view').getByText(String(DUE_DAY)).click();
      await save(page);
    },
    wrong: (page) => cell(page, 'Tom Becker', 4),
    expectation: { check: 'text', expected: `${month} ${DUE_DAY}, ${today.getFullYear()}` },
  },
  'price-loses-cents': {
    steps: async (page) => {
      await edit(page, 'Tom Becker');
      const price = field(page, 'Price').locator('input');
      await price.click();
      await price.press('ControlOrMeta+a');
      await price.pressSequentially('1499.95', { delay: 40 });
      await save(page);
    },
    wrong: (page) => cell(page, 'Tom Becker', 5),
    expectation: { check: 'text', expected: '$1,499.95' },
  },
  'phone-lost-on-tab': {
    steps: async (page) => {
      await edit(page, 'Mira Olsen');
      await page.getByText('Contacts').click();
      await page.locator('#phone').click();
      await page.locator('#phone').pressSequentially('5550102030', { delay: 40 });
      await page.getByText('Repair', { exact: true }).click();
      await page.getByText('Contacts').click();
    },
    wrong: (page) => page.locator('#phone'),
    expectation: { check: 'value', expected: '(555) 010-2030' },
  },
  'tag-removes-all': {
    steps: async (page) => {
      await edit(page, 'Mira Olsen');
      await field(page, 'Tags').locator('nz-select').click();
      await option(page, 'Brakes').click();
      await option(page, 'Wheels').click();
      await page.keyboard.press('Escape');
      await field(page, 'Tags').locator('nz-select-item').first().locator('.anticon-close').click();
    },
    wrong: (page) => field(page, 'Tags').locator('nz-select'),
    expectation: { check: 'text', expected: 'Wheels' },
  },
  'archive-wrong-row': {
    steps: async (page) => {
      await page.getByRole('columnheader', { name: 'Price' }).click();
      await settled(page);
      await menu(page, 'Ivan Petrov', 'Archive');
    },
    wrong: (page) => page.getByRole('cell', { name: 'Ivan Petrov' }),
    expectation: { check: 'hidden' },
  },
  'mechanic-mixed-up': {
    steps: async (page) => {
      await edit(page, 'Tom Becker');
      await page.locator('nz-select').filter({ hasText: 'Bella Archer' }).click();
      await option(page, 'Carl Archer').hover();
      await page.mouse.wheel(0, 640);
      await option(page, 'Fiona Cole').click();
      await save(page);
    },
    wrong: (page) => cell(page, 'Tom Becker', 3),
    expectation: { check: 'text', expected: 'Fiona Cole' },
  },
  'tooltip-stale': {
    steps: async (page) => {
      await edit(page, 'Mira Olsen');
      const price = field(page, 'Price').locator('input');
      await price.click();
      await price.press('ControlOrMeta+a');
      await price.pressSequentially('200', { delay: 40 });
      await save(page);
      await cell(page, 'Mira Olsen', 5).locator('span').hover();
      await expect(page.locator('.ant-tooltip-inner')).toBeVisible();
    },
    wrong: (page) => page.locator('.ant-tooltip-inner'),
    expectation: { check: 'text', expected: 'Parts: $80' },
  },
  'switch-not-saved': {
    steps: async (page) => {
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.locator('nz-switch').click();
      await page.getByText('Inches').click();
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(page.getByText('Settings saved')).toBeVisible();
      await page.locator('.p-drawer-close-button').click();
      await expect(page.locator('.p-drawer')).toHaveCount(0);
      await page.getByRole('button', { name: 'Settings' }).click();
    },
    wrong: (page) => page.locator('nz-switch button'),
    expectation: { check: 'checked' },
  },
  'total-not-updated': {
    steps: async (page) => {
      await menu(page, 'Nora Quinn', 'Delete');
      await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Delete' }).click();
      await expect(page.locator('.ant-modal-confirm')).toHaveCount(0);
      await settled(page);
    },
    wrong: (page) => page.locator('.total'),
    expectation: { check: 'text', expected: '11 orders' },
  },
  'clear-ignored': {
    steps: async (page) => {
      await page.locator('nz-select.status').click();
      await option(page, 'Ready').click();
      await settled(page);
      await page.locator('nz-select.status').hover();
      await page.locator('nz-select.status .ant-select-clear').click();
      await settled(page);
    },
    wrong: (page) => page.getByText('Only Ready'),
    expectation: { check: 'hidden' },
  },
  'card-stays-active': {
    steps: async (page) => {
      await page.locator('.card').filter({ hasText: 'Ready' }).click();
      await settled(page);
      await page.locator('.card').filter({ hasText: 'Ready' }).click();
      await settled(page);
    },
    wrong: (page) => page.getByText('Only Ready'),
    expectation: { check: 'hidden' },
  },
};
