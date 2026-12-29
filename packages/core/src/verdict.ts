import { z } from 'zod';
import type { Plan, PlanAssertion } from './schema.ts';

/** What one run of a compiled plan left behind. */
export const runResultSchema = z.object({
  /** Set when the run never got to the test: no container, no browser, no site. */
  infrastructureError: z.string().optional(),
  /** For watched runs: whether the wrong value was on the page after each step. */
  seen: z.array(z.boolean()).optional(),
  steps: z.array(
    z.object({
      id: z.string(),
      passed: z.boolean(),
      durationMs: z.number(),
      error: z.string().optional(),
    }),
  ),
  assertion: z
    .object({
      passed: z.boolean(),
      durationMs: z.number(),
      /** What Playwright saw. Absent when it could not find the element at all. */
      actual: z.union([z.string(), z.number(), z.boolean()]).optional(),
      error: z.string().optional(),
    })
    .optional(),
});

export type RunResult = z.infer<typeof runResultSchema>;

export type Verdict = 'reproduced' | 'not-reproduced' | 'broken' | 'infrastructure-error' | 'flaky';

export type Reason =
  | 'same-value'
  | 'passed'
  | 'step-failed'
  | 'element-missing'
  | 'different-value'
  | 'no-site'
  | 'runs-disagree';

export interface Judgement {
  verdict: Verdict;
  reason: Reason;
  /** The step that failed, when one did. */
  stepId?: string;
  detail?: string;
}

const squeeze = (value: unknown) => String(value).replace(/\s+/g, ' ').trim();

/** The wrong value from the recording, in the words Playwright uses for it. */
export function observedValue(assertion: PlanAssertion): string {
  switch (assertion.check) {
    case 'text':
    case 'value':
    case 'count':
      return squeeze(assertion.observed);
    case 'hidden':
      return 'visible';
    case 'enabled':
      return assertion.expected ? 'disabled' : 'enabled';
    case 'checked':
      return assertion.expected ? 'unchecked' : 'checked';
  }
}

export function judge(plan: Plan, result: RunResult): Judgement {
  if (result.infrastructureError) {
    return {
      verdict: 'infrastructure-error',
      reason: 'no-site',
      detail: result.infrastructureError,
    };
  }
  const failed = result.steps.find((step) => !step.passed);
  if (failed) {
    const opening = failed.id === plan.steps[0]!.id;
    return {
      verdict: opening ? 'infrastructure-error' : 'broken',
      reason: opening ? 'no-site' : 'step-failed',
      stepId: failed.id,
      ...(failed.error ? { detail: failed.error } : {}),
    };
  }
  const { assertion } = result;
  if (!assertion || result.steps.length !== plan.steps.length) {
    return {
      verdict: 'infrastructure-error',
      reason: 'no-site',
      detail: 'The run stopped before the final check',
    };
  }
  if (assertion.passed) return { verdict: 'not-reproduced', reason: 'passed' };
  if (assertion.actual === undefined) {
    return {
      verdict: 'broken',
      reason: 'element-missing',
      ...(assertion.error ? { detail: assertion.error } : {}),
    };
  }
  const { className } = plan.assertion as { className?: string };
  const actual = className
    ? String(assertion.actual).split(/\s+/).includes(className)
      ? 'checked'
      : 'unchecked'
    : squeeze(assertion.actual);
  const observed = observedValue(plan.assertion);
  // "Still fails" is not enough: another value means another problem.
  if (actual !== observed) {
    return {
      verdict: 'broken',
      reason: 'different-value',
      detail: `Recorded “${observed}”, now “${actual}”`,
    };
  }
  return { verdict: 'reproduced', reason: 'same-value' };
}

export function combine(judgements: readonly Judgement[]): Judgement {
  const [first, ...rest] = judgements;
  if (!first) throw new Error('No runs to judge');
  if (rest.every((item) => item.verdict === first.verdict)) return first;
  const infrastructure = judgements.find((item) => item.verdict === 'infrastructure-error');
  if (infrastructure) return infrastructure;
  return {
    verdict: 'flaky',
    reason: 'runs-disagree',
    detail: judgements.map((item) => item.verdict).join(', '),
  };
}
