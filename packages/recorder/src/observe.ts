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
  /** The class that means "on" for a switch that has no other sign of it. */
  className?: string;
  /** How many elements like this one are on the page. */
  count?: number;
}

const CONTROLS = 'button, input, select, textarea, [aria-disabled]';
const TOGGLES = '[role="switch"], [role="checkbox"], [role="radio"]';
/** Switches that say nothing about their state to a screen reader, or to a test. */
const SWITCH_CLASSES: Record<string, string> = { '.ant-switch': 'ant-switch-checked' };

function toggleState(element: Element): Pick<Observation, 'checked' | 'className'> {
  if (isToggle(element)) return { checked: element.checked };
  if (element.matches(TOGGLES)) return { checked: element.getAttribute('aria-checked') === 'true' };
  const known = Object.entries(SWITCH_CLASSES).find(([selector]) => element.matches(selector));
  return known ? { checked: element.classList.contains(known[1]), className: known[1] } : {};
}

/** Everything that can be said about the element the tester pointed at. */
export function observe(start: Element, privacy: Privacy): Observation {
  // The mouse is over the innermost element: the knob of a switch, the text of a button.
  const element = start.closest(`button, ${TOGGLES}`) ?? start;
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
    ...toggleState(element),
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
  privacy?: Privacy,
): Assertion {
  const safe = (text: string) => privacy?.standIn(text) ?? text;
  const wanted = seen.candidates.filter(
    ({ within }) =>
      (row === 'position') ===
      (within !== undefined && 'nth' in within && within.nth !== undefined),
  );
  const target = { candidates: wanted.length > 0 ? wanted : seen.candidates };
  switch (expectation.check) {
    case 'text':
      return {
        check: 'text',
        target,
        expected: safe(expectation.expected),
        observed: safe(seen.text),
      };
    case 'value':
      return {
        check: 'value',
        target,
        expected: safe(expectation.expected),
        observed: safe(seen.value ?? ''),
      };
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
      return {
        check: 'checked',
        target,
        expected: !seen.checked,
        ...(seen.className ? { className: seen.className } : {}),
      };
  }
}
