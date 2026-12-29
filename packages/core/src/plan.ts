import { z } from 'zod';
import { assertionCandidates, describeTarget, pickCandidate } from './locator.ts';
import {
  planSchema,
  type Journal,
  type JournalStep,
  type Plan,
  type PlanAssertion,
  type PlanStep,
  type PlanTarget,
  type Target,
} from './schema.ts';

function choose(target: Target): PlanTarget {
  return { candidates: target.candidates, pick: pickCandidate(target) };
}

export function picked(target: PlanTarget) {
  return target.candidates[target.pick]!;
}

const sameTarget = (a: Target, b: Target) =>
  JSON.stringify(a.candidates[pickCandidate(a)]) === JSON.stringify(b.candidates[pickCandidate(b)]);

/** Free simplifications: they cannot change what the page sees, so no run is needed. */
function simplify(steps: JournalStep[]): JournalStep[] {
  return steps.filter((step, index) => {
    const next = steps[index + 1];
    if (!next || step.kind === 'navigate' || next.kind === 'navigate') return true;
    const typesNext = next.kind === 'fill' && sameTarget(step.target, next.target);
    // A click that only put the cursor into the field, or a text that was typed over.
    return !(typesNext && (step.kind === 'click' || step.kind === 'fill'));
  });
}

function stepTitle(step: Exclude<JournalStep, { kind: 'navigate' }>): string {
  const where = describeTarget(step.target.candidates[pickCandidate(step.target)]!);
  switch (step.kind) {
    case 'click':
      return `Click ${where}`;
    case 'dblclick':
      return `Double-click ${where}`;
    case 'fill':
      return 'text' in step.value ? `Fill in ${where}` : `Fill in ${where} with made-up data`;
    case 'press':
      return `Press ${step.key} in ${where}`;
    case 'check':
      return `${step.checked ? 'Check' : 'Uncheck'} ${where}`;
    case 'select':
      return `Select in ${where}`;
    case 'hover':
      return `Point at ${where}`;
    case 'scroll':
      return `Scroll ${where}`;
  }
}

/** Input masks may move the cursor a moment after the key, so they get the pace of a person. */
const MASK_DELAY = 50;

function toPlanStep(step: JournalStep): PlanStep {
  if (step.kind === 'navigate') {
    const url = new URL(step.url);
    const path = `${url.pathname.replace(/^\/+/, '/')}${url.search}${url.hash}`;
    return { id: step.id, kind: 'goto', path, title: `Open ${path}`.slice(0, 300) };
  }
  const base = { id: step.id, title: stepTitle(step).slice(0, 300), target: choose(step.target) };
  switch (step.kind) {
    case 'click':
    case 'dblclick':
      return { ...base, kind: step.kind };
    case 'fill':
      return {
        ...base,
        kind: 'fill',
        value: step.value,
        ...(step.reformatted ? { keyDelay: MASK_DELAY } : {}),
      };
    case 'press':
      return { ...base, kind: 'press', key: step.key };
    case 'check':
      return { ...base, kind: 'check', checked: step.checked };
    case 'select':
      return { ...base, kind: 'select', option: step.option };
    case 'hover':
      return { ...base, kind: 'hover' };
    case 'scroll':
      return { ...base, kind: 'scroll', top: step.top };
  }
}

const LEAVE_PAUSE = 1_500;

/**
 * A person sees "Saved" and only then leaves the page. A test is faster and would cancel the
 * request, so it would stay red even after the bug is fixed.
 */
function waitBefore(step: JournalStep, journal: Journal): Pick<PlanStep, 'waitFor' | 'pause'> {
  const index = journal.steps.indexOf(step);
  const previous = journal.steps[index - 1];
  const leaves =
    step.kind === 'navigate' ||
    journal.steps.some((other) => other.kind === 'navigate' && other.causedBy === step.id);
  if (!leaves || !previous || previous.kind === 'navigate') return {};
  if (step.appeared) return { waitFor: choose(step.appeared) };
  return { pause: Math.min(LEAVE_PAUSE, Math.round(step.at - previous.at)) };
}

export class PlanError extends Error {}

export function buildPlan(journal: Journal): Plan {
  const first = journal.steps[0]!;
  if (first.kind !== 'navigate') throw new PlanError('The recording does not start with a page');
  const { origin } = new URL(first.url);

  const own = journal.steps.filter((step, index) => {
    if (step.kind !== 'navigate' || index === 0) return true;
    if (step.causedBy) return false;
    if (new URL(step.url).origin !== origin) {
      throw new PlanError(`The recording leaves ${origin}; only one site is supported`);
    }
    return true;
  });

  own.forEach((step, index) => {
    if (step.kind === 'navigate' || own[index - 1]?.kind !== 'scroll') return;
    const { by, ...rest } = step.target.candidates[pickCandidate(step.target)]!;
    // Which items such a list keeps in the page depends on how it was scrolled, so "the eighth"
    // would quietly pick another one.
    if (by === 'css' && 'value' in rest && rest.value.includes(':nth')) {
      throw new PlanError(
        'An item far down a long list can only be found by its text, which strict privacy leaves out',
      );
    }
  });

  const candidates = assertionCandidates(journal.assertion);
  if (candidates.length === 0) {
    throw new PlanError(
      journal.assertion.check === 'hidden'
        ? 'The checked element can only be found by its place on the page, and something will always be there'
        : 'The checked element can only be found by the wrong text it shows',
    );
  }

  const steps = simplify(own).map((step) => ({
    ...toPlanStep(step),
    ...waitBefore(step, journal),
  }));

  // A calendar opens on the current month, so next month the test would pick another day.
  const dated = own.some((step) => step.kind === 'click' && step.calendar);
  const clock =
    dated && journal.startedAt !== undefined
      ? { time: journal.startedAt, timezone: journal.timezone }
      : undefined;

  return planSchema.parse({
    version: 1,
    title: journal.title,
    origin,
    viewport: journal.viewport,
    clock,
    steps,
    assertion: { ...journal.assertion, target: choose({ candidates }) } as PlanAssertion,
  });
}

const MAX_PAUSE = 3_000;

/**
 * The same plan with the tester's timing: key-by-key typing and the pauses between steps.
 * Slow, so it is only used when the quick plan did not show the bug, which is typical for races.
 */
export function withRecordedTiming(plan: Plan, journal: Journal): Plan {
  const recorded = new Map(journal.steps.map((step) => [step.id, step]));
  let previous: number | null = null;
  const steps = plan.steps.map((step): PlanStep => {
    const source = recorded.get(step.id);
    if (!source) return step;
    const pause = previous === null ? 0 : Math.min(MAX_PAUSE, Math.round(source.at - previous));
    previous = source.at;
    const timed = pause > 100 ? { ...step, pause: Math.max(pause, step.pause ?? 0) } : step;
    if (timed.kind !== 'fill' || source.kind !== 'fill') return timed;
    return { ...timed, keyDelay: Math.min(1_000, Math.round(source.keyDelay ?? 50)) };
  });
  const last = journal.steps.at(-1)!;
  const wait = Math.min(MAX_PAUSE, Math.round(journal.assertedAt - last.at));
  return { ...plan, steps, assertionPause: Math.max(0, wait) };
}

/** Only looks at the result as late as the tester did: enough when a wrong value shows up late. */
export function withLateCheck(plan: Plan, journal: Journal): Plan {
  return { ...plan, assertionPause: withRecordedTiming(plan, journal).assertionPause };
}

/** Everything an LLM is allowed to change. It never touches the check itself. */
export const planEditSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  drop: z.array(z.string()).default([]),
  titles: z.array(z.object({ id: z.string(), title: z.string().min(1).max(300) })).default([]),
  picks: z.array(z.object({ id: z.string(), pick: z.number().int().min(0) })).default([]),
});

export type PlanEdit = z.infer<typeof planEditSchema>;

/** Steps that may be removed: not the page opening, not the last action before the symptom. */
export function removableSteps(plan: Plan): string[] {
  return plan.steps.slice(1, -1).map((step) => step.id);
}

export function dropSteps(plan: Plan, ids: readonly string[]): Plan {
  const removable = new Set(removableSteps(plan));
  return {
    ...plan,
    steps: plan.steps.filter((step) => !ids.includes(step.id) || !removable.has(step.id)),
  };
}

export function applyEdit(plan: Plan, edit: PlanEdit): Plan {
  const titles = new Map(edit.titles.map((item) => [item.id, item.title]));
  const picks = new Map(edit.picks.map((item) => [item.id, item.pick]));
  const edited = dropSteps(plan, edit.drop);
  return planSchema.parse({
    ...edited,
    title: edit.title ?? edited.title,
    steps: edited.steps.map((step) => {
      const next = { ...step, title: titles.get(step.id) ?? step.title };
      const pick = picks.get(step.id);
      if (next.kind === 'goto' || pick === undefined) return next;
      if (pick >= next.target.candidates.length) return next;
      return { ...next, target: { ...next.target, pick } };
    }),
  });
}
