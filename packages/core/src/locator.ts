import type { Assertion, Candidate, Target } from './schema.ts';

const ORDER: Record<Candidate['by'], number> = {
  testId: 0,
  role: 1,
  label: 2,
  placeholder: 3,
  text: 4,
  css: 5,
};

function score(candidate: Candidate): number {
  let result = ORDER[candidate.by];
  // A role without a name says little: "some button".
  if (candidate.by === 'role' && candidate.name === undefined) result += 3.5;
  if (candidate.within) result += 0.5;
  if (candidate.within?.nth !== undefined) result += 1;
  // Not unique, so the test has to rely on the position. Any unique candidate is better.
  if (candidate.matches > 1) result += 10;
  return result;
}

export function pickCandidate(target: Target): number {
  let best = 0;
  target.candidates.forEach((candidate, index) => {
    if (score(candidate) < score(target.candidates[best]!)) best = index;
  });
  return best;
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
  if (assertion.check !== 'text') return candidates;
  const observed = normalize(assertion.observed);
  if (!observed) return candidates;
  const depends = (value: string | undefined) =>
    value !== undefined && normalize(value) !== '' && observed.includes(normalize(value));
  return candidates.filter((candidate) => {
    if (depends(candidate.within?.hasText)) return false;
    if (candidate.by === 'text') return !depends(candidate.value);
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
    code += `.getByRole(${literal(within.role)}`;
    code += within.name === undefined ? ')' : `, { name: ${literal(within.name)}, exact: true })`;
    if (within.hasText !== undefined) code += `.filter({ hasText: ${literal(within.hasText)} })`;
    if (within.nth !== undefined) code += `.nth(${within.nth})`;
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
  if (candidate.by === 'role') {
    result = candidate.name ? `${candidate.role} ${quote(candidate.name)}` : candidate.role;
  } else {
    result = quote(candidate.value);
  }
  const { within } = candidate;
  if (within?.hasText) result += ` in ${within.role} ${quote(within.hasText)}`;
  else if (within?.nth !== undefined) result += ` in ${within.role} ${within.nth + 1}`;
  return result;
}
