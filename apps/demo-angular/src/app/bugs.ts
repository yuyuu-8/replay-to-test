export const BUGS = {
  'page-not-reset': 'Filtering from a later page leaves the table on that page, so it looks empty',
  'due-date-shifted': 'The due date is saved one day earlier than the one picked in the calendar',
  'price-loses-cents': 'Cents typed into the masked price are dropped on save',
  'phone-lost-on-tab': 'The phone is empty after a visit to another tab of the dialog',
  'tag-removes-all': 'Removing one tag removes all of them',
  'archive-wrong-row': 'After sorting, Archive in the row menu hides another order',
  'mechanic-mixed-up': 'Picking a mechanic far down the list assigns the one before',
  'tooltip-stale': 'The tooltip of the price keeps the old parts cost after an edit',
  'switch-not-saved': 'The reminders switch is back to its old value after saving',
  'total-not-updated': 'The number of orders stays the same after one is deleted',
  'card-stays-active': 'Clicking a status card again does not remove its filter',
  'clear-ignored': 'The cross in the status filter empties the field but keeps the filter',
} as const;

export type BugId = keyof typeof BUGS;

const STORAGE_KEY = 'workshop-bugs';

// `?bugs=a,b` turns bugs on for the browser session, `?bugs=` turns all of them off.
export function readBugs(): void {
  const param = new URLSearchParams(location.search).get('bugs');
  if (param !== null) sessionStorage.setItem(STORAGE_KEY, param);
}

export function hasBug(id: BugId): boolean {
  return (sessionStorage.getItem(STORAGE_KEY) ?? '').split(',').includes(id);
}
