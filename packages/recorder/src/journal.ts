import type { Candidate, JournalStep } from '@rtt/core';
import { candidatesFor } from './candidates.ts';
import { actionable, isShown, isTextField, isToggle, squeeze, type TextField } from './dom.ts';
import { watchHover, watchScroll } from './hover.ts';
import type { Privacy } from './privacy.ts';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewStep = DistributiveOmit<JournalStep, 'at'>;

export interface JournalSink {
  /** Adds a step or replaces the one with the same id. Called as things happen, never in batches. */
  put(step: NewStep): void;
  remove(id: string): void;
}

export interface JournalOptions {
  privacy: Privacy;
  sink: JournalSink;
  /** Elements of the recorder itself, which must not end up in the recording. */
  ignore?: (event: Event) => boolean;
}

interface Pointed {
  element: Element;
  active: boolean;
  candidates: Candidate[];
  /** What has to happen before the element can be clicked: pointing at a menu, scrolling a list. */
  approach: Approach[];
  calendar: boolean;
}

type Approach =
  | { kind: 'hover'; candidates: Candidate[] }
  | { kind: 'scroll'; candidates: Candidate[]; top: number };

const DAY = /^\d{1,2}$/;

/** A month: at least four weeks of cells with nothing but small numbers in them. */
function isDay(element: Element): boolean {
  if (!DAY.test(squeeze(element.textContent))) return false;
  const month = element.closest('table, [role="grid"]');
  const cells = [...(month?.querySelectorAll('td, [role="gridcell"]') ?? [])];
  return (
    cells.length >= 28 &&
    cells.every((cell) => cell.textContent?.trim() === '' || DAY.test(squeeze(cell.textContent)))
  );
}

interface Typing {
  id: string;
  element: TextField;
  candidates: Candidate[];
  first: number;
  last: number;
  keys: number;
  reformatted: boolean;
  /** The characters that were pressed, or null when the text got there in another way. */
  pressed: string | null;
}

/** What the next key does to the text that is already in the field. */
type Before = 'replaces' | 'appends' | 'other';

function beforeKey(element: TextField): Before {
  const { value, selectionStart: from, selectionEnd: to } = element;
  if (value === '' || (from === 0 && to === value.length)) return 'replaces';
  return from === value.length && to === value.length ? 'appends' : 'other';
}

/** `12,500` came out of a mask. It adds the comma itself and may not accept a typed one. */
const withoutGroups = (value: string) =>
  /^\D{0,3}\d{1,3}([, ]\d{3})+(\.\d*)?\D{0,3}$/.test(value)
    ? value.replace(/(?<=\d)[, ](?=\d{3})/g, '')
    : value;

const MESSAGES =
  '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), ' +
  '[class*="toast" i], [class*="snackbar" i], ' +
  '.ant-message-notice, .ant-notification-notice';

/** Remembers the latest message the page has shown: "Saved", "Deal created" and so on. */
function watchMessages(privacy: Privacy) {
  let latest: Element | null = null;
  const observer = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      const changed = target instanceof Element ? target : target.parentElement;
      const added = [...addedNodes].find((node) => node instanceof Element);
      latest =
        changed?.closest(MESSAGES) ??
        (added?.matches(MESSAGES) ? added : added?.querySelector(MESSAGES)) ??
        latest;
    }
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });
  return {
    take(): Candidate[] {
      const element = latest;
      latest = null;
      if (!element?.isConnected || !isShown(element)) return [];
      const text = squeeze(element.textContent);
      // "Loading…" is not an outcome, and numbers differ from run to run.
      if (/[\d…]|\.{3}/.test(text) || !privacy.looksStatic(text)) return [];
      return candidatesFor(element, privacy).filter(
        (candidate) => candidate.by === 'text' && candidate.matches === 1 && !candidate.within,
      );
    },
    stop: () => observer.disconnect(),
  };
}

const KEYS = new Set(['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown']);

export function recordJournal({ privacy, sink, ignore }: JournalOptions): () => void {
  const prefix = Math.random().toString(36).slice(2, 8);
  let counter = 0;
  const nextId = () => `${prefix}-${++counter}`;

  const clickTargets = new Map<string, Candidate[]>();
  let pointed: Pointed | null = null;
  let typing: Typing | null = null;
  let before: Before = 'other';
  let lastClick: { id: string; element: Element } | null = null;
  let previousClick: { id: string; element: Element } | null = null;

  const inspect = (event: Event): Pointed | null => {
    const start = event.composedPath()[0];
    if (!(start instanceof Element)) return null;
    const { element, active } = actionable(start);
    const candidates = candidatesFor(element, privacy);
    const list = scrolling.needed(element);
    const approach: Approach[] = hover
      .pathTo(element)
      .map((trigger) => ({ kind: 'hover', candidates: trigger }));
    if (list) {
      const { top } = list;
      approach.push({ kind: 'scroll', candidates: candidatesFor(list.list, privacy), top });
    }
    return { element, active, candidates, approach, calendar: isDay(element) };
  };

  function putApproach(steps: Approach[]) {
    for (const { candidates, ...step } of steps) {
      put({ ...step, id: nextId(), target: { candidates } });
    }
  }

  const hover = watchHover(privacy);
  const scrolling = watchScroll();
  const messages = watchMessages(privacy);
  const appeared = new Map<string, Candidate[]>();

  function put(step: NewStep) {
    if ('target' in step && step.target.candidates.length === 0) return;
    if (!appeared.has(step.id)) appeared.set(step.id, messages.take());
    const candidates = appeared.get(step.id)!;
    if (step.kind === 'click') clickTargets.set(step.id, step.target.candidates);
    sink.put(candidates.length > 0 ? { ...step, appeared: { candidates } } : step);
  }

  function commitClick({ element, active, candidates, approach, calendar }: Pointed) {
    pointed = null;
    const field = typing;
    typing = null;
    if (!active) {
      // Clicking an empty spot after typing means "leave the field". Tab says it precisely.
      if (field) {
        const target = { candidates: field.candidates };
        put({ id: nextId(), kind: 'press', target, key: 'Tab' });
        return;
      }
    }
    // A toggle and a native select report the outcome through `change`.
    putApproach(approach);
    if (isToggle(element) || element instanceof HTMLSelectElement) return;
    const id = nextId();
    previousClick = lastClick;
    lastClick = { id, element };
    put({ id, kind: 'click', target: { candidates }, ...(calendar ? { calendar } : {}) });
  }

  function typedText({ pressed }: Typing, value: string) {
    // The page shows the masked text later, and strict privacy has to recognise it.
    privacy.typed(value, false);
    return pressed ?? withoutGroups(value);
  }

  function putFill(state: Typing, value: string) {
    const secret = state.element instanceof HTMLInputElement && state.element.type === 'password';
    const pauses = state.keys > 1 ? (state.last - state.first) / (state.keys - 1) : undefined;
    put({
      id: state.id,
      kind: 'fill',
      target: { candidates: state.candidates },
      value: privacy.typed(state.reformatted ? typedText(state, value) : value, secret),
      ...(pauses === undefined ? {} : { keyDelay: Math.min(5_000, Math.round(pauses)) }),
      ...(state.reformatted ? { reformatted: true } : {}),
    });
  }

  const on: { [K in keyof WindowEventMap]?: (event: WindowEventMap[K]) => void } = {
    scroll(event) {
      if (event.target instanceof Element) scrolling.scrolled(event.target);
    },

    pointerdown(event) {
      hover.pressed();
      pointed = event.button === 0 ? inspect(event) : null;
    },

    pointerup() {
      // The list closed on mousedown and took the option with it, so `click` will not come.
      if (pointed && !pointed.element.isConnected) commitClick(pointed);
    },

    click(event) {
      // Without a pointer this click was made by the browser: a label passes it on to its input,
      // Enter presses the submit button. Both are already in the journal.
      if (event.isTrusted && pointed) commitClick(pointed);
    },

    dblclick() {
      if (!lastClick || !previousClick || lastClick.element !== previousClick.element) return;
      const candidates = clickTargets.get(previousClick.id);
      if (!candidates) return;
      sink.remove(lastClick.id);
      put({ id: previousClick.id, kind: 'dblclick', target: { candidates } });
      lastClick = previousClick = null;
    },

    change(event) {
      const element = event.target;
      if (isToggle(element)) {
        const known = pointed?.element === element ? pointed.candidates : null;
        const candidates = known ?? candidatesFor(element, privacy);
        put({ id: nextId(), kind: 'check', target: { candidates }, checked: element.checked });
        pointed = null;
      } else if (element instanceof HTMLSelectElement) {
        const option = element.selectedOptions[0]?.label;
        const candidates = candidatesFor(element, privacy);
        if (option) put({ id: nextId(), kind: 'select', target: { candidates }, option });
        pointed = null;
      }
    },

    beforeinput(event) {
      const element = event.composedPath()[0];
      before = isTextField(element) ? beforeKey(element) : 'other';
    },

    input(event) {
      const element = event.composedPath()[0];
      if (!isTextField(element)) return;
      const now = performance.now();
      if (typing?.element !== element) {
        typing = {
          id: nextId(),
          element,
          candidates: candidatesFor(element, privacy),
          first: now,
          last: now,
          keys: 0,
          reformatted: false,
          pressed: before === 'replaces' ? '' : null,
        };
      }
      const state = typing;
      const { inputType, data } = event as InputEvent;
      if (before === 'replaces') state.pressed = '';
      if (before === 'other' || state.pressed === null) state.pressed = null;
      else if (inputType === 'insertText' && data) state.pressed += data;
      else if (inputType === 'deleteContentBackward') state.pressed = state.pressed.slice(0, -1);
      else state.pressed = null;
      before = 'other';
      state.last = now;
      state.keys += 1;
      const raw = element.value;
      putFill(state, raw);
      // Input masks rewrite the text right after the event.
      setTimeout(() => {
        if (element.value === raw || typing !== state) return;
        state.reformatted = true;
        putFill(state, element.value);
      });
    },

    keydown(event) {
      hover.pressed();
      if (!event.isTrusted || event.isComposing) return;
      const element = event.composedPath()[0];
      if (!(element instanceof Element)) return;
      const inField = isTextField(element);
      const onControl = !inField && actionable(element).active;
      const key = event.key === ' ' ? 'Space' : event.key;
      if (key === 'Space') {
        // Space on a checkbox reports itself through `change`.
        if (!onControl || isToggle(element)) return;
      } else if (!KEYS.has(key) || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (key === 'Enter' && element instanceof HTMLTextAreaElement) return;
      // Tab and arrows matter only when they end typing or move inside a widget.
      if (key === 'Tab' && !typing) return;
      if (key.startsWith('Arrow') && !onControl && !element.closest('[role="combobox"]')) return;
      const known = typing?.element === element ? typing.candidates : null;
      typing = null;
      pointed = null;
      const candidates = known ?? candidatesFor(element, privacy);
      put({
        id: nextId(),
        kind: 'press',
        target: { candidates },
        key: key as Extract<NewStep, { kind: 'press' }>['key'],
      });
    },
  };

  const listeners = Object.entries(on).map(([type, handler]) => {
    const listener = (event: Event) => {
      if (!ignore?.(event)) (handler as (event: Event) => void)(event);
    };
    window.addEventListener(type, listener, { capture: true, passive: true });
    return () => window.removeEventListener(type, listener, { capture: true });
  });
  // Outside of the loop: over the recorder's own panel the mouse is over nothing.
  const onMove = (event: PointerEvent) => {
    const target = event.composedPath()[0];
    hover.moved(target instanceof Element && !ignore?.(event) ? target : null, event);
  };
  window.addEventListener('pointerover', onMove, { capture: true, passive: true });
  return () => {
    // The problem may be in the very tooltip that is open now.
    putApproach(hover.current().map((candidates) => ({ kind: 'hover', candidates })));
    window.removeEventListener('pointerover', onMove, { capture: true });
    messages.stop();
    hover.stop();
    scrolling.stop();
    listeners.forEach((stop) => stop());
  };
}
