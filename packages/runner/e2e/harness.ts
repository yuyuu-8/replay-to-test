// Runs inside the page in place of the extension's content script.
import type { Assertion } from '@rtt/core';
import {
  describePage,
  observe,
  Privacy,
  recordJournal,
  toAssertion,
  type Expectation,
  type NewStep,
  type PageOpened,
  type PrivacyMode,
} from '@rtt/recorder';

declare global {
  interface Window {
    rttPut(step: NewStep): void;
    rttRemove(id: string): void;
    rttPage(page: PageOpened): void;
    rttAssert(element: Element, expectation: Expectation, row?: 'position'): Assertion;
    rttStop(): void;
    rttPrivacy?: PrivacyMode;
  }
}

if (window === window.top) {
  const privacy = new Privacy(window.rttPrivacy ?? 'open');
  window.rttPage(describePage(location.href));
  window.rttStop = recordJournal({
    privacy,
    sink: { put: (step) => window.rttPut(step), remove: (id) => window.rttRemove(id) },
  });
  window.rttAssert = (element, expectation, row) =>
    toAssertion(observe(element, privacy), expectation, row, privacy);
}
