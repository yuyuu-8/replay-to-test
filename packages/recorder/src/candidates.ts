import type { Candidate } from '@rtt/core';
import { isShown, isTextField, nameOf, roleOf, squeeze } from './dom.ts';
import type { Privacy } from './privacy.ts';

const MAX_TEXT = 80;
const MAX_SCAN = 3_000;

const ROLE_SELECTORS: Record<string, string> = {
  button: 'button, [role="button"], input',
  link: 'a[href], [role="link"]',
  checkbox: 'input[type="checkbox"], [role="checkbox"]',
  radio: 'input[type="radio"], [role="radio"]',
  row: 'tr, [role="row"]',
  cell: 'td, [role="cell"]',
  option: 'option, [role="option"]',
  textbox: 'input, textarea, [role="textbox"], [contenteditable]',
  combobox: 'select, input, [role="combobox"]',
};

type Fields = Candidate extends infer C
  ? C extends Candidate
    ? Omit<C, 'matches' | 'index' | 'within'>
    : never
  : never;

function byRole(root: ParentNode, role: string, name?: string): Element[] {
  return [...root.querySelectorAll(ROLE_SELECTORS[role] ?? '*')]
    .slice(0, MAX_SCAN)
    .filter(
      (element) =>
        roleOf(element) === role &&
        isShown(element) &&
        (name === undefined || nameOf(element) === name),
    );
}

/** The way `getByText` with `exact` does it: the innermost elements with exactly this text. */
function byText(root: ParentNode, text: string): Element[] {
  return [...root.querySelectorAll('*:not(script, style, noscript)')].filter(
    (element) =>
      squeeze(element.textContent) === text &&
      ![...element.children].some((child) => squeeze(child.textContent) === text),
  );
}

function cssPath(element: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    // Ids with digits are usually generated and change on every load.
    if (node.id && !/\d/.test(node.id)) {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const tag = node.localName;
    if (tag === 'body' || tag === 'html') {
      parts.unshift(tag);
      break;
    }
    const twins = [...(node.parentElement?.children ?? [])].filter((x) => x.localName === tag);
    parts.unshift(twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(node) + 1})` : tag);
  }
  return parts.join(' > ');
}

function labelOf(element: Element): string {
  const labels = (element as HTMLInputElement).labels;
  return labels?.length ? nameOf(element) : squeeze(element.getAttribute('aria-label'));
}

/** A text that tells this row from the others, taken from another cell than the element itself. */
function rowText(row: Element, element: Element, rows: Element[], privacy: Privacy): string | null {
  const cells = [...row.children].filter((cell) => !cell.contains(element));
  for (const cell of cells) {
    const text = squeeze(cell.textContent);
    if (!/\p{L}{2}/u.test(text) || text.length > MAX_TEXT || !privacy.mayShow(cell, text)) continue;
    const needle = text.toLowerCase();
    if (rows.filter((x) => squeeze(x.textContent).toLowerCase().includes(needle)).length === 1) {
      return text;
    }
  }
  return null;
}

/**
 * Every reasonable way to find the element again, with the number of matches right now.
 * Has to run before the page reacts to the click: a second later the element may be gone.
 */
export function candidatesFor(element: Element, privacy: Privacy): Candidate[] {
  const result: Candidate[] = [];

  const add = (fields: Fields, found: Element[], within?: Candidate['within']) => {
    const index = found.indexOf(element);
    if (index < 0) return;
    result.push({
      ...fields,
      matches: found.length,
      index,
      ...(within ? { within } : {}),
    } as Candidate);
  };

  const usable = (text: string) =>
    text !== '' && text.length <= MAX_TEXT && privacy.mayShow(element, text) ? text : null;

  const testId = element.getAttribute('data-testid');
  const role = roleOf(element);
  const name = role ? usable(nameOf(element)) : null;
  const text = usable(squeeze(element.textContent));

  const local = (root: ParentNode, within?: Candidate['within']) => {
    if (testId && privacy.looksStatic(testId)) {
      const found = [...root.querySelectorAll(`[data-testid="${CSS.escape(testId)}"]`)];
      add({ by: 'testId', value: testId }, found, within);
    }
    if (role && name) add({ by: 'role', role, name }, byRole(root, role, name), within);
    if (text && !isTextField(element)) add({ by: 'text', value: text }, byText(root, text), within);
  };

  local(document);

  const label = usable(labelOf(element));
  if (label) {
    const found = [...document.querySelectorAll('*')].filter((x) => labelOf(x) === label);
    add({ by: 'label', value: label }, found);
  }
  const placeholder = element.getAttribute('placeholder');
  if (placeholder && privacy.looksStatic(placeholder)) {
    const found = [...document.querySelectorAll('[placeholder]')].filter(
      (x) => x.getAttribute('placeholder') === placeholder,
    );
    add({ by: 'placeholder', value: placeholder }, found);
  }

  const row = element.closest('tr, [role="row"]');
  if (row && row !== element) {
    const rows = byRole(document, 'row');
    const hasText = rowText(row, element, rows, privacy);
    const scopes: Candidate['within'][] = [{ role: 'row', nth: Math.max(0, rows.indexOf(row)) }];
    if (hasText) scopes.unshift({ role: 'row', hasText });
    for (const within of scopes) {
      local(row, within);
      if (role) add({ by: 'role', role }, byRole(row, role), within);
    }
  }

  const css = cssPath(element);
  add({ by: 'css', value: css }, [...document.querySelectorAll(css)]);
  return result.slice(0, 12);
}
