import type { Assertion, Journal, JournalStep } from '@rtt/core';
import type { NewStep } from './journal.ts';

export interface PageOpened {
  url: string;
  /** Wall clock time when the browser started to open the page. */
  openedAt: number;
  type: 'navigate' | 'reload' | 'back_forward' | 'prerender';
  referrer: string;
}

export function describePage(url: string): PageOpened {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return {
    url,
    openedAt: performance.timeOrigin,
    type: entry?.type ?? 'navigate',
    referrer: document.referrer,
  };
}

export interface SessionState {
  startedAt: number;
  steps: JournalStep[];
}

const CAUSE_WINDOW = 10_000;

/**
 * The journal of one recording across page loads. Plain data plus pure updates, because the
 * extension's service worker can be stopped at any moment and has to pick up from storage.
 */
export function startSession(now: number): SessionState {
  return { startedAt: now, steps: [] };
}

export function putStep(state: SessionState, step: NewStep, now: number): SessionState {
  const index = state.steps.findIndex((known) => known.id === step.id);
  if (index < 0) {
    const at = Math.max(0, now - state.startedAt);
    return { ...state, steps: [...state.steps, { ...step, at } as JournalStep] };
  }
  const steps = [...state.steps];
  steps[index] = { ...step, at: steps[index]!.at } as JournalStep;
  return { ...state, steps };
}

export function removeStep(state: SessionState, id: string): SessionState {
  return { ...state, steps: state.steps.filter((step) => step.id !== id) };
}

export function pageOpened(state: SessionState, page: PageOpened, now: number): SessionState {
  const last = state.steps.at(-1);
  const opened = page.openedAt - state.startedAt;
  const followed =
    page.type === 'navigate' &&
    page.referrer !== '' &&
    last !== undefined &&
    last.kind !== 'navigate' &&
    opened - last.at < CAUSE_WINDOW;
  const step: NewStep = {
    id: `page-${state.steps.length + 1}`,
    kind: 'navigate',
    url: page.url,
    ...(followed ? { causedBy: last.id } : {}),
  };
  return putStep(state, step, now);
}

export function finishSession(
  state: SessionState,
  details: Pick<Journal, 'title' | 'viewport' | 'timezone'> & { assertion: Assertion },
  now: number,
): Journal {
  const { startedAt, steps } = state;
  return { version: 1, ...details, startedAt, steps, assertedAt: now - startedAt };
}
