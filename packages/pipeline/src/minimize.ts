import { dropSteps, removableSteps, type Judgement, type Plan } from '@rtt/core';

export interface Oracle {
  /** Runs the plan on the version with the bug. */
  check: (plan: Plan) => Promise<Judgement>;
  /** Runs it on a version without the bug, when there is one. */
  control?: (plan: Plan) => Promise<Judgement>;
}

export interface MinimizeOptions {
  /** Steps that are probably not needed, best guesses first. Only changes the order of attempts. */
  hints?: readonly string[];
  maxRuns?: number;
  /** How many attempts may run at the same time. */
  parallel?: number;
}

export type MinimizeOutcome =
  | 'shortened'
  | 'already-minimal'
  /** The page looks just as wrong without the actions, so runs cannot tell which ones matter. */
  | 'cannot-tell';

export interface Minimized {
  plan: Plan;
  outcome: MinimizeOutcome;
  runs: number;
}

/**
 * "The amount did not change after saving" looks the same when nothing was saved at all. For
 * such bugs "the value is still wrong" says nothing about a step, and shortening would throw
 * the bug away. One run without any input tells the two kinds of bugs apart.
 */
function withoutInput(plan: Plan): Plan | null {
  const inputs = plan.steps
    .slice(1)
    .filter((step) => ['fill', 'check', 'select'].includes(step.kind))
    .map((step) => step.id);
  if (inputs.length === 0) return null;
  return { ...plan, steps: plan.steps.filter((step) => !inputs.includes(step.id)) };
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let end = items.length; end > 0; end -= size) {
    result.push(items.slice(Math.max(0, end - size), end));
  }
  return result;
}

export async function minimize(
  original: Plan,
  oracle: Oracle,
  { hints = [], maxRuns = 25, parallel = 1 }: MinimizeOptions = {},
): Promise<Minimized> {
  let runs = 0;
  let best = original;

  const holds = async (plan: Plan): Promise<boolean> => {
    runs += 1;
    if ((await oracle.check(plan)).verdict !== 'reproduced') return false;
    if (!oracle.control) return true;
    runs += 1;
    return (await oracle.control(plan)).verdict === 'not-reproduced';
  };

  if (removableSteps(best).length === 0) return { plan: best, outcome: 'already-minimal', runs };

  if (!oracle.control) {
    const probe = withoutInput(best);
    if (probe) {
      runs += 1;
      if ((await oracle.check(probe)).verdict === 'reproduced') {
        return { plan: best, outcome: 'cannot-tell', runs };
      }
    }
  }

  const known = new Set(removableSteps(best));
  const suggested = hints.filter((id) => known.has(id));
  if (suggested.length > 0) {
    const candidate = dropSteps(best, suggested);
    if (await holds(candidate)) best = candidate;
  }

  // Later steps first: they depend on the earlier ones, not the other way round.
  let size = Math.max(1, Math.ceil(removableSteps(best).length / 2));
  while (runs < maxRuns) {
    const attempts = chunks(removableSteps(best), size);
    let changed = false;
    while (attempts.length > 0 && runs < maxRuns) {
      const batch = attempts.splice(0, parallel);
      const base = best;
      const results = await Promise.all(batch.map((ids) => holds(dropSteps(base, ids))));
      const good = batch.filter((_, index) => results[index]);
      if (good.length === 0) continue;
      changed = true;
      const together = dropSteps(base, good.flat());
      // Each of them can go alone, which does not mean that all of them can go at once.
      best = good.length === 1 || (await holds(together)) ? together : dropSteps(base, good[0]!);
    }
    if (size === 1 && !changed) break;
    size = Math.max(1, Math.floor(size / 2));
  }

  const outcome = best.steps.length < original.steps.length ? 'shortened' : 'already-minimal';
  return { plan: best, outcome, runs };
}
