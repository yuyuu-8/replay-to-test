import type { Locator, Page } from '@playwright/test';
import type { BugId } from '@rtt/demo/bugs';
import type { Expectation } from '@rtt/recorder';

export interface Finding {
  /** The element the tester points at while the bug is on the screen. */
  element: (page: Page) => Locator;
  expectation: Expectation;
  row?: 'position';
}

const cell = (page: Page, merchant: string, column: number) =>
  page.getByRole('row').filter({ hasText: merchant }).getByRole('cell').nth(column);

export const FINDINGS: Record<BugId, Finding> = {
  'page-not-reset': {
    element: (page) => page.getByText('No deals found'),
    expectation: { check: 'hidden' },
  },
  'sort-as-text': {
    element: (page) => page.getByRole('row').nth(1).getByRole('cell').nth(4),
    expectation: { check: 'text', expected: '$5,400' },
    row: 'position',
  },
  'stale-search': {
    element: (page) => page.getByRole('cell', { name: 'Blue Harbor Cafe', exact: true }),
    expectation: { check: 'hidden' },
  },
  'row-not-refreshed': {
    element: (page) => cell(page, 'Northside Auto', 4),
    expectation: { check: 'text', expected: '$47,000' },
  },
  'draft-kept': {
    element: (page) => page.getByLabel('Note'),
    expectation: { check: 'value', expected: '' },
  },
  'chip-stays': {
    element: (page) => page.getByText('Status: Funded'),
    expectation: { check: 'hidden' },
  },
  'save-stuck': {
    element: (page) => page.getByRole('button', { name: 'Create' }),
    expectation: { check: 'enabled' },
  },
  'selection-kept': {
    element: (page) => page.getByText('6 selected'),
    expectation: { check: 'text', expected: '1 selected' },
  },
  'double-create': {
    element: (page) => page.getByText('14 deals'),
    expectation: { check: 'text', expected: '13 deals' },
  },
  'settings-not-saved': {
    element: (page) => page.getByLabel('Email notifications'),
    expectation: { check: 'checked' },
  },
};
