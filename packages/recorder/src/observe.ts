import type { Assertion, Candidate } from '@rtt/core';
import { candidatesFor } from './candidates.ts';
import { isTextField, isToggle, squeeze } from './dom.ts';
import type { Privacy } from './privacy.ts';

export interface Observation {
  candidates: Candidate[];
  text: string;
  value?: string;
  enabled?: boolean;
  checked?: boolean;
  /** How many elements like this one are on the page. */
  count?: number;
}

const CONTROLS = 'button, input, select, textarea, [aria-disabled]';

/** Everything that can be said about the element the tester pointed at. */
export function observe(element: Element, privacy: Privacy): Observation {
  const candidates = candidatesFor(element, privacy);
  const alike = candidates.find((item) => !item.within && item.by !== 'css');
  return {
    candidates,
    text: squeeze(element.textContent),
    ...(isTextField(element) ? { value: element.value } : {}),
    ...(element.matches(CONTROLS)
      ? {
          enabled:
            !element.matches(':disabled') && element.getAttribute('aria-disabled') !== 'true',
        }
      : {}),
    ...(isToggle(element) ? { checked: element.checked } : {}),
    ...(alike ? { count: alike.matches } : {}),
  };
}

export type Expectation =
  | { check: 'text' | 'value'; expected: string }
  | { check: 'count'; expected: number }
  | { check: 'hidden' | 'enabled' | 'checked' };

export function toAssertion(
  seen: Observation,
  expectation: Expectation,
  /** `position`: "the first row" is meant, whatever deal it shows. */
  row: 'content' | 'position' = 'content',
): Assertion {
  const wanted = seen.candidates.filter(({ within }) =>
    row === 'position' ? within?.nth !== undefined : within?.nth === undefined,
  );
  const target = { candidates: wanted.length > 0 ? wanted : seen.candidates };
  switch (expectation.check) {
    case 'text':
      return { check: 'text', target, expected: expectation.expected, observed: seen.text };
    case 'value':
      return { check: 'value', target, expected: expectation.expected, observed: seen.value ?? '' };
    case 'count':
      return {
        check: 'count',
        target,
        expected: expectation.expected,
        observed: seen.count ?? 0,
      };
    case 'hidden':
      return { check: 'hidden', target };
    case 'enabled':
      return { check: 'enabled', target, expected: !seen.enabled };
    case 'checked':
      return { check: 'checked', target, expected: !seen.checked };
  }
}
