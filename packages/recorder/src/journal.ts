import type { Candidate, JournalStep } from '@rtt/core';
import { candidatesFor } from './candidates.ts';
import { actionable, isShown, isTextField, isToggle, squeeze, type TextField } from './dom.ts';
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
}

interface Typing {
  id: string;
  element: TextField;
  candidates: Candidate[];
  first: number;
  last: number;
  keys: number;
  reformatted: boolean;
}

const MESSAGES =
  '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"]), ' +
  '[class*="toast" i], [class*="snackbar" i]';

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
  let lastClick: { id: string; element: Element } | null = null;
  let previousClick: { id: string; element: Element } | null = null;

  const inspect = (event: Event): Pointed | null => {
    const start = event.composedPath()[0];
    if (!(start instanceof Element)) return null;
    const { element, active } = actionable(start);
    return { element, active, candidates: candidatesFor(element, privacy) };
  };

  const messages = watchMessages(privacy);
  const appeared = new Map<string, Candidate[]>();

  function put(step: NewStep) {
    if ('target' in step && step.target.candidates.length === 0) return;
    if (!appeared.has(step.id)) appeared.set(step.id, messages.take());
    const candidates = appeared.get(step.id)!;
    if (step.kind === 'click') clickTargets.set(step.id, step.target.candidates);
    sink.put(candidates.length > 0 ? { ...step, appeared: { candidates } } : step);
  }

  function commitClick({ element, active, candidates }: Pointed) {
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
    if (isToggle(element) || element instanceof HTMLSelectElement) return;
    const id = nextId();
    previousClick = lastClick;
    lastClick = { id, element };
    put({ id, kind: 'click', target: { candidates } });
  }

  function putFill(state: Typing, value: string) {
    const secret = state.element instanceof HTMLInputElement && state.element.type === 'password';
    const pauses = state.keys > 1 ? (state.last - state.first) / (state.keys - 1) : undefined;
    put({
      id: state.id,
      kind: 'fill',
      target: { candidates: state.candidates },
      value: privacy.typed(value, secret),
      ...(pauses === undefined ? {} : { keyDelay: Math.min(5_000, Math.round(pauses)) }),
      ...(state.reformatted ? { reformatted: true } : {}),
    });
  }

  const on: { [K in keyof WindowEventMap]?: (event: WindowEventMap[K]) => void } = {
    pointerdown(event) {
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
        };
      }
      const state = typing;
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
  return () => {
    messages.stop();
    listeners.forEach((stop) => stop());
  };
}
