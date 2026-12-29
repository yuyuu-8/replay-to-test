export const BUGS = {
  'page-not-reset': 'Filtering from a later page leaves the table on that page, so it looks empty',
  'sort-as-text': 'Sorting by amount compares the numbers as text',
  'stale-search': 'A slow answer to an earlier search replaces the results of the latest one',
  'row-not-refreshed': 'The table keeps the old value after a deal is edited',
  'draft-kept': 'Changes dropped with Cancel are back when the dialog opens again',
  'chip-stays': 'Clearing the status filter leaves its chip above the table',
  'save-stuck': 'Create stays disabled after an invalid amount is corrected',
  'selection-kept': 'Rows selected on the previous page still count as selected',
  'double-create': 'A double click on Create adds the deal twice',
  'settings-not-saved': 'The notifications switch is back to its old value after leaving the page',
} as const;

export type BugId = keyof typeof BUGS;

const STORAGE_KEY = 'mini-crm-bugs';

// `?bugs=a,b` turns bugs on for the browser session, `?bugs=` turns all of them off.
// The choice has to outlive full page loads, whose URLs do not carry the parameter.
export function readBugs(): void {
  const param = new URLSearchParams(location.search).get('bugs');
  if (param !== null) sessionStorage.setItem(STORAGE_KEY, param);
}

export function hasBug(id: BugId): boolean {
  return (sessionStorage.getItem(STORAGE_KEY) ?? '').split(',').includes(id);
}
