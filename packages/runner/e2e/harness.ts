// Runs inside the page in place of the extension's content script.
import {
  describePage,
  observe,
  Privacy,
  recordJournal,
  type NewStep,
  type Observation,
  type PageOpened,
} from '@rtt/recorder';

declare global {
  interface Window {
    rttPut(step: NewStep): void;
    rttRemove(id: string): void;
    rttPage(page: PageOpened): void;
    rttObserve(element: Element): Observation;
  }
}

if (window === window.top) {
  const privacy = new Privacy('open');
  window.rttPage(describePage(location.href));
  recordJournal({
    privacy,
    sink: { put: (step) => window.rttPut(step), remove: (id) => window.rttRemove(id) },
  });
  window.rttObserve = (element) => observe(element, privacy);
}
