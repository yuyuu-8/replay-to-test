import type { Candidate } from '@rtt/core';
import { candidatesFor } from './candidates.ts';
import { isShown } from './dom.ts';
import type { Privacy } from './privacy.ts';

/** Tooltips and menus open after a delay, usually a fraction of a second. */
const OPENS_WITHIN = 1_000;
const MAX_RECORDS = 50;

interface Reveal {
  trigger: Element;
  /** What opened: a menu, a tooltip. */
  root: Element;
  candidates: Candidate[];
  written: boolean;
}

const floating = (element: Element) =>
  ['fixed', 'absolute'].includes(getComputedStyle(element).position);

/** The layer that opened, unless it was already around the mouse, like a dialog that loads. */
function layerWithout(trigger: Element, start: Element): Element | null {
  for (let node: Element | null = start; node; node = node.parentElement) {
    if (node.contains(trigger)) return null;
    if (floating(node)) return node;
  }
  return null;
}

/**
 * Nearly all mouse movement means nothing. This finds the little that does: something opened
 * over the page while the mouse rested on an element and nothing was pressed.
 */
export function watchHover(privacy: Privacy) {
  let under: Element | null = null;
  let place = '';
  /** Since when, or null once something was pressed there. */
  let since: number | null = null;
  let reveals: Reveal[] = [];

  const observer = new MutationObserver((records) => {
    if (!under || since === null || performance.now() - since > OPENS_WITHIN) return;
    const trigger = under.closest('button, a[href], [role="button"]') ?? under;
    // A list that redraws itself has already thrown the element away.
    if (!trigger.isConnected) return;
    reveals = reveals.filter(({ root }) => root.isConnected && isShown(root));
    for (const record of records.slice(0, MAX_RECORDS)) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element) || !node.isConnected) continue;
        if (reveals.some(({ root }) => root.contains(node))) continue;
        const root = layerWithout(trigger, node);
        if (!root) continue;
        const candidates = candidatesFor(trigger, privacy);
        reveals.push({ trigger, root, candidates, written: false });
      }
    }
  });
  // Layers that are always in the page and only change their style are not noticed. Following
  // styles as well reports every animation that happens to run under the mouse.
  observer.observe(document, { subtree: true, childList: true });

  /** What to point at, in this order, to get to the element. */
  function pathTo(element: Element): Candidate[][] {
    const reveal = reveals.find(({ root }) => root.contains(element));
    if (!reveal || reveal.written) return [];
    reveal.written = true;
    return [...pathTo(reveal.trigger), reveal.candidates];
  }

  return {
    moved(element: Element | null, { clientX, clientY }: PointerEvent) {
      under = element;
      const now = `${clientX},${clientY}`;
      // When something opens under a mouse that stands still, the browser reports it as well.
      if (now === place) return;
      place = now;
      since = performance.now();
    },
    /** From here on, whatever opens is an answer to the press and not to the mouse. */
    pressed() {
      since = null;
    },
    pathTo,
    /** The layer that is open because of where the mouse is right now. */
    current(): Candidate[][] {
      const reveal = [...reveals]
        .reverse()
        .find(
          ({ root, trigger }) =>
            isShown(root) && under && (trigger.contains(under) || root.contains(under)),
        );
      return reveal ? pathTo(reveal.root) : [];
    },
    stop: () => observer.disconnect(),
  };
}

/** Lists that keep only the visible items in the page: an item far down needs scrolling first. */
export function watchScroll() {
  const scrolled = new Set<Element>();
  const virtual = new Set<Element>();
  const written = new WeakMap<Element, number>();
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      for (const list of scrolled) if (list.contains(target)) virtual.add(list);
    }
  });
  observer.observe(document, { subtree: true, childList: true });
  return {
    scrolled(list: Element) {
      scrolled.add(list);
    },
    /** The list to scroll before the element can be found, when that is needed. */
    needed(element: Element): { list: Element; top: number } | null {
      const list = [...virtual].find((item) => item.contains(element));
      const top = Math.round(list?.scrollTop ?? 0);
      if (!list || top === (written.get(list) ?? 0)) return null;
      written.set(list, top);
      return { list, top };
    },
    stop: () => observer.disconnect(),
  };
}
