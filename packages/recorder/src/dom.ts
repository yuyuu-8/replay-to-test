import { computeAccessibleName, getRole } from 'dom-accessibility-api';

const NO_ROLE = new Set(['generic', 'none', 'presentation']);

export const squeeze = (text: string | null | undefined) =>
  (text ?? '').replace(/\s+/g, ' ').trim();

export function roleOf(element: Element): string | null {
  const role = getRole(element);
  return role && !NO_ROLE.has(role) && /^[a-z]+$/.test(role) ? role : null;
}

export const nameOf = (element: Element) => squeeze(computeAccessibleName(element));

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

export interface Actionable {
  element: Element;
  /** False for plain text and empty areas, where a click only moves the focus away. */
  active: boolean;
}

/** People click icons and texts; the test should click the control around them. */
export function actionable(start: Element): Actionable {
  const control = start.closest('label')?.control;
  if (control) return { element: control, active: true };
  const known = start.closest(ACTIONABLE);
  if (known) return { element: known, active: true };

  // A clickable <div>: `cursor: pointer` is inherited, so its owner is the outermost one.
  let owner: Element | null = null;
  for (let node: Element | null = start; node; node = node.parentElement) {
    if (getComputedStyle(node).cursor !== 'pointer') break;
    owner = node;
  }
  return owner ? { element: owner, active: true } : { element: start, active: false };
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
