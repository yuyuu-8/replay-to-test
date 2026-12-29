import type { TypedValue } from '@rtt/core';
import { squeeze } from './dom.ts';

/**
 * `open` is for test sites with made-up data. `strict` is for everything else: typed text and
 * page data stay in the page, only static interface texts may leave it.
 */
export type PrivacyMode = 'open' | 'strict';

const DATA_CONTAINERS =
  'td, [role="cell"], [role="gridcell"], [contenteditable], textarea, output, dd';
const STATIC_CONTAINERS =
  'button, label, legend, th, h1, h2, h3, h4, h5, h6, nav, [role="button"], [role="tab"], ' +
  '[role="menuitem"], [role="columnheader"], [role="heading"], [role="option"]';

export class Privacy {
  private readonly aliases = new Map<string, string>();

  constructor(readonly mode: PrivacyMode) {}

  /** The text of a field, or a stand-in for it. Passwords never leave the page in any mode. */
  typed(value: string, secret: boolean): TypedValue {
    if (this.mode === 'open' && !secret) return { text: value };
    let alias = this.aliases.get(value);
    if (!alias) {
      alias = `v${this.aliases.size + 1}`;
      this.aliases.set(value, alias);
    }
    // The shape of a password would give away its length and structure.
    const shape = secret ? 'password' : value.replace(/\d/g, '9').replace(/\p{L}/gu, 'a');
    return { alias, shape: shape.slice(0, 300) };
  }

  /** Whether a text shown by the element may be written down. */
  mayShow(element: Element, text: string): boolean {
    if (this.mode === 'open') return true;
    if (element.closest(DATA_CONTAINERS) || !element.closest(STATIC_CONTAINERS)) return false;
    return this.looksStatic(text);
  }

  looksStatic(text: string): boolean {
    if (/\d{3}|@|[$€£]/.test(text)) return false;
    const plain = squeeze(text).toLowerCase();
    return ![...this.aliases.keys()].some(
      (value) => value.length > 2 && plain.includes(value.toLowerCase()),
    );
  }

  /** Ids in paths and everything after `?` can point at a person. */
  url(href: string): string {
    if (this.mode === 'open') return href;
    const { origin, pathname } = new URL(href);
    return origin + pathname.replace(/\/[^/]*\d[^/]*/g, '/0');
  }
}
