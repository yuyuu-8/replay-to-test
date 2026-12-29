import { expect, type Page } from '@playwright/test';
import type { BugId } from '../src/bugs';

export interface Scenario {
  /** What the tester does. All of it must work whether the bug is on or off. */
  steps: (page: Page) => Promise<void>;
  /** What the tester expected to see. Fails only while the bug is on. */
  expected: (page: Page) => Promise<void>;
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });

const settled = (page: Page) =>
  expect(page.getByRole('table', { name: 'Deals' })).toHaveAttribute('aria-busy', 'false');

async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

export const SCENARIOS: Record<BugId, Scenario> = {
  'page-not-reset': {
    steps: async (page) => {
      await page.getByRole('button', { name: 'Next' }).click();
      await page.getByRole('button', { name: 'Next' }).click();
      await choose(page, 'Status', 'In review');
      await settled(page);
    },
    expected: (page) => expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(3),
  },
  'sort-as-text': {
    steps: async (page) => {
      await page.getByText('Amount', { exact: true }).click();
      await settled(page);
    },
    expected: (page) =>
      expect(page.getByRole('table').getByRole('row').nth(1)).toContainText('$5,400'),
  },
  'stale-search': {
    steps: async (page) => {
      await page.getByPlaceholder('Search merchant').pressSequentially('blue r', { delay: 40 });
      await settled(page);
      // The table is right at first. The stale answers arrive later.
      await page.waitForTimeout(1_200);
    },
    expected: (page) => expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(1),
  },
  'row-not-refreshed': {
    steps: async (page) => {
      await row(page, 'Northside Auto').getByRole('button', { name: 'Edit' }).click();
      await page.getByLabel('Amount', { exact: true }).fill('47000');
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
    },
    expected: (page) => expect(row(page, 'Northside Auto')).toContainText('$47,000'),
  },
  'draft-kept': {
    steps: async (page) => {
      await row(page, 'Northside Auto').getByRole('button', { name: 'Edit' }).click();
      await page.getByLabel('Note').fill('Call back on Monday');
      await page.getByRole('button', { name: 'Cancel' }).click();
      await row(page, 'Northside Auto').getByRole('button', { name: 'Edit' }).click();
    },
    expected: (page) => expect(page.getByLabel('Note')).toHaveValue(''),
  },
  'chip-stays': {
    steps: async (page) => {
      await choose(page, 'Status', 'Funded');
      await page.getByRole('button', { name: 'Clear filters' }).click();
      await settled(page);
    },
    expected: (page) => expect(page.getByTestId('filter-chips')).toHaveText(''),
  },
  'save-stuck': {
    steps: async (page) => {
      await page.getByRole('button', { name: 'New deal' }).click();
      await page.getByLabel('Merchant').fill('River Cafe');
      await choose(page, 'Manager', 'Boris Lee');
      const amount = page.getByLabel('Amount', { exact: true });
      await amount.fill('50');
      await amount.press('Tab');
      await amount.fill('5000');
    },
    expected: (page) => expect(page.getByRole('button', { name: 'Create' })).toBeEnabled(),
  },
  'selection-kept': {
    steps: async (page) => {
      await page.getByRole('checkbox', { name: 'Select all' }).check();
      await page.getByRole('button', { name: 'Next' }).click();
      await settled(page);
      await page.getByRole('checkbox', { name: 'Select Lakeview Florist' }).check();
    },
    expected: (page) => expect(page.getByText(/^\d+ selected$/)).toHaveText('1 selected'),
  },
  'double-create': {
    steps: async (page) => {
      await page.getByRole('button', { name: 'New deal' }).click();
      await page.getByLabel('Merchant').fill('River Cafe');
      await choose(page, 'Manager', 'Boris Lee');
      await page.getByLabel('Amount', { exact: true }).fill('5000');
      await page.getByRole('button', { name: 'Create' }).dblclick();
      await expect(page.getByRole('dialog')).toBeHidden();
      await settled(page);
    },
    expected: (page) => expect(page.getByText(/^\d+ deals$/)).toHaveText('13 deals'),
  },
  'settings-not-saved': {
    steps: async (page) => {
      await page.getByRole('link', { name: 'Settings' }).click();
      await page.getByLabel('Email notifications').check();
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(page.getByText('Settings saved')).toBeVisible();
      await page.getByRole('link', { name: 'Deals' }).click();
      await page.getByRole('link', { name: 'Settings' }).click();
    },
    expected: (page) => expect(page.getByLabel('Email notifications')).toBeChecked(),
  },
};
