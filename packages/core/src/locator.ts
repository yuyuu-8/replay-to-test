import type { Assertion, Candidate, Target } from './schema.ts';

const ORDER: Record<Candidate['by'], number> = {
  testId: 0,
  role: 1,
  label: 2,
  placeholder: 3,
  text: 4,
  title: 4.2,
  css: 5,
};

function score(candidate: Candidate): number {
  let result = ORDER[candidate.by];
  // A role without a name says little: "some button".
  if (candidate.by === 'role' && candidate.name === undefined) result += 3.5;
  const { within } = candidate;
  if (within && 'css' in within) result += candidate.by === 'css' ? -0.7 : 0.6;
  else if (within) result += within.nth === undefined ? 0.5 : 1.5;
  if (candidate.matches > 1) {
    // "The fourth cell of the row about Tom" is stable, "the fourth button of the page" is not:
    // any unique candidate is better.
    const column = candidate.by === 'role' && /cell$/.test(candidate.role) && within?.hasText;
    result += column ? 0 : 10;
  }
  return result;
}

export function pickCandidate(target: Target): number {
  let best = 0;
  target.candidates.forEach((candidate, index) => {
    if (score(candidate) < score(target.candidates[best]!)) best = index;
  });
  return best;
}

function isPlace(candidate: Candidate): boolean {
  const { within } = candidate;
  if (within && 'nth' in within && within.nth !== undefined) return true;
  if (candidate.by === 'role' && candidate.name === undefined) return true;
  if (candidate.by !== 'css') return false;
  const last = candidate.value.split(/[\s>]+/).at(-1)!;
  return last.includes(':nth') || !/^[.#]|-/.test(last);
}

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * A locator must not depend on the very value it checks: "the cell that says $45,000 should
 * say $47,000" finds nothing once the bug is fixed.
 */
export function assertionCandidates(assertion: Assertion): Candidate[] {
  const { candidates } = assertion.target;
  if (assertion.check === 'count') {
    return candidates.filter(({ matches, within }) => !within && matches === assertion.observed);
  }
  // "It should not be here" cannot be said about a place: another row will always be the third.
  if (assertion.check === 'hidden') return candidates.filter((item) => !isPlace(item));
  if (assertion.check !== 'text') return candidates;
  const observed = normalize(assertion.observed);
  if (!observed) return candidates;
  const depends = (value: string | undefined) =>
    value !== undefined && normalize(value) !== '' && observed.includes(normalize(value));
  return candidates.filter((candidate) => {
    const { within } = candidate;
    // A caption stands next to the element, so it is there whatever the element shows.
    if (within && !('css' in within) && depends(within.hasText)) return false;
    if (candidate.by === 'text' || candidate.by === 'title') return !depends(candidate.value);
    if (candidate.by === 'role') return !depends(candidate.name);
    return true;
  });
}

/** JSON is almost a JS literal: only the two line separators need extra care. */
export function literal(value: string | number | boolean): string {
  if (typeof value !== 'string') return String(value);
  const body = JSON.stringify(value)
    .slice(1, -1)
    .replace(/\\"/g, '"')
    .replace(/'/g, "\\'")
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `'${body}'`;
}

export function locatorCode(candidate: Candidate, options: { all?: boolean } = {}): string {
  let code = 'page';
  const { within } = candidate;
  if (within) {
    if ('css' in within) {
      code += `.locator(${literal(`css=${within.css}`)})`;
    } else {
      code += `.getByRole(${literal(within.role)}`;
      code += within.name === undefined ? ')' : `, { name: ${literal(within.name)}, exact: true })`;
    }
    if (within.hasText !== undefined) code += `.filter({ hasText: ${literal(within.hasText)} })`;
    if ('nth' in within && within.nth !== undefined) code += `.nth(${within.nth})`;
  }
  switch (candidate.by) {
    case 'testId':
      code += `.getByTestId(${literal(candidate.value)})`;
      break;
    case 'role':
      code += `.getByRole(${literal(candidate.role)}`;
      code +=
        candidate.name === undefined ? ')' : `, { name: ${literal(candidate.name)}, exact: true })`;
      break;
    case 'label':
      code += `.getByLabel(${literal(candidate.value)}, { exact: true })`;
      break;
    case 'placeholder':
      code += `.getByPlaceholder(${literal(candidate.value)}, { exact: true })`;
      break;
    case 'text':
      code += `.getByText(${literal(candidate.value)}, { exact: true })`;
      break;
    case 'title':
      code += `.getByTitle(${literal(candidate.value)}, { exact: true })`;
      break;
    case 'css':
      code += `.locator(${literal(`css=${candidate.value}`)})`;
      break;
  }
  if (!options.all && candidate.matches > 1) code += `.nth(${candidate.index})`;
  return code;
}

const quote = (value: string) => `“${value.length > 60 ? `${value.slice(0, 59)}…` : value}”`;

export function describeTarget(candidate: Candidate): string {
  let result: string;
  const { within } = candidate;
  if (within && 'css' in within) {
    // People call a field by its caption. The rest is a selector, which tells them nothing.
    if (candidate.by === 'css') return quote(within.hasText ?? candidate.value);
    return describeTarget({ ...candidate, within: undefined });
  }
  if (candidate.by === 'role') {
    result = candidate.name ? `${candidate.role} ${quote(candidate.name)}` : candidate.role;
  } else {
    result = quote(candidate.value);
  }
  if (within?.hasText) result += ` in ${within.role} ${quote(within.hasText)}`;
  else if (within?.nth !== undefined) result += ` in ${within.role} ${within.nth + 1}`;
  return result;
}
