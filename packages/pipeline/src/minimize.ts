import { dropSteps, removableSteps, type Judgement, type Plan } from '@rtt/core';

export interface Oracle {
  /** Runs the plan on the version with the bug. */
  check: (plan: Plan) => Promise<Judgement>;
  /** Runs it on a version without the bug, when there is one. */
  control?: (plan: Plan) => Promise<Judgement>;
  /** After which steps the wrong value was already on the page. */
  watch?: (plan: Plan) => Promise<boolean[] | undefined>;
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
  /** The wrong value was there before the actions, so runs cannot tell which of them matter. */
  | 'cannot-tell';

export interface Minimized {
  plan: Plan;
  outcome: MinimizeOutcome;
  runs: number;
  /** Steps that stayed because no run can tell whether they matter. */
  untested: string[];
}

/**
 * "The amount did not change after saving" looks the same when nothing was saved at all. For
 * such a bug "the value is still wrong" says nothing about the save, and shortening would throw
 * the bug away.
 *
 * So the first question is when the wrong value appeared. Steps up to that moment can be tested
 * by removing them: without a step that matters the value will not appear. Any later step may be
 * the one that had to change the value, and only a fixed version could tell.
 */
async function untouchable(plan: Plan, watch: Oracle['watch']): Promise<Set<string>> {
  const seen = await watch?.(plan);
  const first = seen ? seen.indexOf(true) : 0;
  if (first < 0) return new Set();
  return new Set(plan.steps.slice(first + 1).map((step) => step.id));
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

  let keep = new Set<string>();
  const done = (outcome: MinimizeOutcome): Minimized => ({
    plan: best,
    outcome,
    runs,
    untested: removableSteps(best).filter((id) => keep.has(id)),
  });

  const holds = async (plan: Plan): Promise<boolean> => {
    runs += 1;
    if ((await oracle.check(plan)).verdict !== 'reproduced') return false;
    if (!oracle.control) return true;
    runs += 1;
    return (await oracle.control(plan)).verdict === 'not-reproduced';
  };

  if (removableSteps(best).length === 0) return done('already-minimal');

  if (!oracle.control) {
    runs += 1;
    keep = await untouchable(best, oracle.watch);
  }
  const removable = (plan: Plan) => removableSteps(plan).filter((id) => !keep.has(id));
  if (removable(best).length === 0) return done('cannot-tell');

  const known = new Set(removable(best));
  const suggested = hints.filter((id) => known.has(id));
  if (suggested.length > 0) {
    const candidate = dropSteps(best, suggested);
    if (await holds(candidate)) best = candidate;
  }

  // Later steps first: they depend on the earlier ones, not the other way round.
  let size = Math.max(1, Math.ceil(removable(best).length / 2));
  while (runs < maxRuns) {
    const attempts = chunks(removable(best), size);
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

  if (best.steps.length < original.steps.length) return done('shortened');
  // "Every step is needed" may be said only when every step was tried.
  return done(keep.size > 0 ? 'cannot-tell' : 'already-minimal');
}
