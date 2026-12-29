import type { Candidate } from '@rtt/core';
import { hasDrawnName, isShown, isTextField, nameOf, roleOf, squeeze, WIDGETS } from './dom.ts';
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
  gridcell: 'td, [role="gridcell"]',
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

/** Unlike the name by role, `getByLabel` does not see texts drawn by CSS. */
function labelOf(element: Element): string {
  const [label] = (element as HTMLInputElement).labels ?? [];
  return squeeze(label ? label.textContent : element.getAttribute('aria-label'));
}

/** Classes that come and go, and the ones a build tool made up. */
const UNSTABLE =
  /^ng-|\d|_|(^|-)(active|open|opened|hover|hovered|focus|focused|selected|checked|disabled|visible|hidden|enter|leave|loading|spinning|animating|pristine|dirty|touched|untouched|valid|invalid|rtl|ltr)(-|$)/;

const LIBRARY = /^(ant|p|cdk|nz|mat|mdc|Mui|btn|form|col|row)(-|$)/;

/** Short selectors for one element, the most telling first. */
function selectorsOf(element: Element): string[] {
  const tag = element.localName;
  const classes = [...element.classList].filter((name) => name.length > 2 && !UNSTABLE.test(name));
  const selectors = (names: string[]) => names.map((name) => `.${CSS.escape(name)}`);
  return [
    ...(element.id && !/\d/.test(element.id) ? [`#${CSS.escape(element.id)}`] : []),
    // The author's own names say more than the library's: `.status`, not `.ant-select`.
    ...selectors(classes.filter((name) => !LIBRARY.test(name))),
    ...(tag.includes('-') ? [tag] : []),
    ...selectors(classes.filter((name) => LIBRARY.test(name))),
  ];
}

const only = (root: ParentNode, selectors: string[]) =>
  selectors.find((selector) => root.querySelectorAll(selector).length === 1);

/** A selector that survives small changes of the page, unlike the full path from `body`. */
function shortCss(element: Element): string {
  const own = selectorsOf(element);
  const unique = only(document, own);
  if (unique) return unique;
  let depth = 0;
  for (let node = element.parentElement; node && depth < 8; node = node.parentElement, depth += 1) {
    const outer = only(document, selectorsOf(node));
    const inner = outer && only(node, [...own, element.localName]);
    if (inner) return `${outer} ${inner}`;
  }
  return cssPath(element);
}

const MAX_CAPTION = 40;
const MAX_CONTROLS = 3;
const CONTROLS = `button, a[href], input, select, textarea, ${WIDGETS}`;

function captionIn(root: Element, element: Element): Text | null {
  // A caption may follow a checkbox or a switch, but the text after a field is about something else.
  const mayFollow = !element.matches(`input, textarea, select, ${WIDGETS}`);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let before: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (element.contains(node)) continue;
    const text = squeeze(node.textContent);
    if (!/\p{L}{2}/u.test(text) || /\d/.test(text) || text.length > MAX_CAPTION) continue;
    if (!node.parentElement || !isShown(node.parentElement)) continue;
    const follows = element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
    if (follows) return before ?? (mayFollow ? (node as Text) : null);
    before = node as Text;
  }
  return before;
}

interface ByCaption {
  within: { css: string; hasText: string };
  value: string;
}

/** Many forms have no real labels, only a text next to the field. That is how people find it. */
function byCaption(element: Element, privacy: Privacy): ByCaption | null {
  let caption: Text | null = null;
  let depth = 0;
  // The search input of a select stands among the chosen values, which are not its caption.
  const field = (isTextField(element) && element.closest(WIDGETS)) || element;
  for (let node = field.parentElement; node && depth < 5; node = node.parentElement, depth += 1) {
    // A whole form or page is no block of one field.
    if (node.querySelectorAll(CONTROLS).length > MAX_CONTROLS) return null;
    caption ??= captionIn(node, field);
    if (!caption) continue;
    const hasText = squeeze(caption.textContent);
    if (!privacy.mayShow(caption.parentElement!, hasText)) return null;
    // The block has to belong to this field alone.
    const value = only(node, [element.localName, ...selectorsOf(element)]);
    if (!value) return null;
    const needle = hasText.toLowerCase();
    const css = selectorsOf(node).find(
      (selector) =>
        [...document.querySelectorAll(selector)].filter((block) =>
          squeeze(block.textContent).toLowerCase().includes(needle),
        ).length === 1,
    );
    if (css) return { within: { css, hasText }, value };
  }
  return null;
}

/** The open list, menu or window the element is in: the same text may also be on the page below. */
function layerOf(element: Element): { root: Element; css: string } | null {
  let found: { root: Element; css: string } | null = null;
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const css = only(document, selectorsOf(node));
    if (css) found = { root: node, css };
    if (['fixed', 'absolute'].includes(getComputedStyle(node).position)) return found;
  }
  return null;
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
    const index = found.findIndex((other) => isSame(other));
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

  // `<li><span>Archive</span></li>`: the text is found in the span, a click on it is the same click.
  const isSame = (other: Element) =>
    other === element ||
    // Inside a select the text is covered by an invisible input, so it cannot be clicked itself.
    (!element.matches(WIDGETS) &&
      element.contains(other) &&
      squeeze(other.textContent) === squeeze(element.textContent));

  const testId = element.getAttribute('data-testid');
  const role = roleOf(element);
  const fullName = role ? nameOf(element) : '';
  // Icon fonts put characters from the private use area into the name.
  const exact = !/\p{Co}/u.test(fullName) && !hasDrawnName(element);
  const name = exact ? usable(fullName) : null;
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

  const title = element.closest('[title]');
  const titleText = usable(squeeze(title?.getAttribute('title')));
  if (title && titleText && (title === element || element.textContent === title.textContent)) {
    const found = [...document.querySelectorAll('[title]')].filter(
      (x) => squeeze(x.getAttribute('title')) === titleText,
    );
    const index = found.indexOf(title);
    result.push({ by: 'title', value: titleText, matches: found.length, index });
  }

  if (text && !isTextField(element) && byText(document, text).length > 1) {
    const layer = layerOf(element);
    if (layer) add({ by: 'text', value: text }, byText(layer.root, text), { css: layer.css });
  }

  if (!name || isTextField(element)) {
    const mute = squeeze(element.textContent) === '' || element.matches(`select, ${WIDGETS}`);
    const field = mute ? byCaption(element, privacy) : null;
    if (field) {
      const { within, value } = field;
      result.push({ by: 'css', value, matches: 1, index: 0, within });
    }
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

  const css = shortCss(element);
  add({ by: 'css', value: css }, [...document.querySelectorAll(css)]);
  return result.slice(0, 12);
}
