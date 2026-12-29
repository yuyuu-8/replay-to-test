import { computeAccessibleName, getRole } from 'dom-accessibility-api';

const NO_ROLE = new Set(['generic', 'none', 'presentation']);

export const squeeze = (text: string | null | undefined) =>
  (text ?? '').replace(/\s+/g, ' ').trim();

export function roleOf(element: Element): string | null {
  const role = getRole(element);
  return role && !NO_ROLE.has(role) && /^[a-z]+$/.test(role) ? role : null;
}

export const nameOf = (element: Element) => squeeze(computeAccessibleName(element));

/**
 * For Playwright texts drawn by CSS are a part of the name: Ant Design puts the colon after a
 * field's label this way, and an exact search for "Phone" does not find "Phone:". How the parts
 * are joined is not specified, so such a name is of no use for an exact search.
 */
export function hasDrawnName(element: Element): boolean {
  const drawn = computeAccessibleName(element, {
    getComputedStyle: (node, pseudo) => getComputedStyle(node, pseudo),
    computedStyleSupportsPseudoElements: true,
  });
  return squeeze(drawn) !== nameOf(element);
}

export function isShown(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true })) return false;
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0;
}

const ACTIONABLE = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'summary',
  ...[
    'button',
    'link',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'tab',
    'checkbox',
    'radio',
    'switch',
    'combobox',
    'treeitem',
  ].map((role) => `[role="${role}"]`),
].join(',');

/** Custom selects without a role. Their inner input is invisible, the box is what people click. */
export const WIDGETS = '.ant-select, .p-select, .p-multiselect, .p-dropdown, .ng-select';

const PART = /(^|-)(clear|remove|close|delete)(-|$)/;
const MAX_PART = 40;

/** A small button inside a clickable box: the cross of a tag, "clear" in a select. */
function partOf(owner: Element, start: Element): Element | null {
  let part: Element | null = null;
  for (let node: Element | null = start; node && node !== owner; node = node.parentElement) {
    const { width, height } = node.getBoundingClientRect();
    if (width > MAX_PART || height > MAX_PART) break;
    if ([...node.classList].some((name) => PART.test(name))) part = node;
  }
  return part;
}

export interface Actionable {
  element: Element;
  /** False for plain text and empty areas, where a click only moves the focus away. */
  active: boolean;
}

/** People click icons and texts; the test should click the control around them. */
export function actionable(start: Element): Actionable {
  const control = start.closest('label')?.control;
  if (control) return { element: control, active: true };
  const widget = start.closest(WIDGETS);
  if (widget) return { element: partOf(widget, start) ?? widget, active: true };
  const known = start.closest(ACTIONABLE);
  if (known) return { element: known, active: true };

  // A clickable <div>: `cursor: pointer` is inherited, so its owner is the outermost one.
  let owner: Element | null = null;
  for (let node: Element | null = start; node; node = node.parentElement) {
    if (getComputedStyle(node).cursor !== 'pointer') break;
    owner = node;
  }
  if (!owner) return { element: start, active: false };
  return { element: partOf(owner, start) ?? owner, active: true };
}

export type TextField = HTMLInputElement | HTMLTextAreaElement;

const NOT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export function isTextField(element: unknown): element is TextField {
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !NOT_TEXT.has(element.type))
  );
}

export function isToggle(element: unknown): element is HTMLInputElement {
  return element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type);
}
