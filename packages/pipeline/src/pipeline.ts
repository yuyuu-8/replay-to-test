import {
  applyEdit,
  buildPlan,
  combine,
  withLateCheck,
  withRecordedTiming,
  type Journal,
  type Judgement,
  type Plan,
} from '@rtt/core';
import type { Advisor } from './advisor.ts';
import { minimize, type MinimizeOutcome } from './minimize.ts';

export type Stage = 'check' | 'timing' | 'repair' | 'repeat' | 'shorten' | 'confirm';

export interface PipelineOptions {
  journal: Journal;
  run: (plan: Plan, stage: Stage) => Promise<Judgement>;
  /** The same site with the bug fixed. Its presence makes the result a proof. */
  runFixed?: (plan: Plan, stage: Stage) => Promise<Judgement>;
  /** Runs the plan and tells after which steps the wrong value was on the page. */
  watch?: (plan: Plan) => Promise<boolean[] | undefined>;
  advisor?: Advisor;
  onStage?: (stage: Stage) => void;
  repeats?: number;
  maxShortenRuns?: number;
  parallel?: number;
}

export interface PipelineResult {
  plan: Plan;
  judgement: Judgement;
  /** `confirmed`: red with the bug and green without it. */
  confirmed: boolean;
  shortening: MinimizeOutcome | 'skipped';
  /** Steps the model finds needless while runs cannot tell. They stay, and a person decides. */
  doubted?: string[];
  /** Why the language model was of no help, when it was asked. */
  advisorError?: string;
}

const NO_EDIT = { drop: [], titles: [], picks: [] };
const MAX_REPAIRS = 3;

/** The next unique locator of the step that failed. */
function otherLocator(plan: Plan, stepId: string, tried: Set<string>): Plan | null {
  const step = plan.steps.find((item) => item.id === stepId);
  if (!step || step.kind === 'goto') return null;
  const pick = step.target.candidates.findIndex(
    (candidate, index) =>
      index !== step.target.pick && candidate.matches === 1 && !tried.has(`${stepId}:${index}`),
  );
  return pick < 0 ? null : applyEdit(plan, { ...NO_EDIT, picks: [{ id: stepId, pick }] });
}

const pickKey = (plan: Plan, stepId: string) => {
  const step = plan.steps.find((item) => item.id === stepId);
  return `${stepId}:${step && step.kind !== 'goto' ? step.target.pick : ''}`;
};

export async function processRecording({
  journal,
  run,
  runFixed,
  watch,
  advisor,
  onStage,
  repeats = 2,
  maxShortenRuns = 25,
  parallel = 1,
}: PipelineOptions): Promise<PipelineResult> {
  let advisorError: string | undefined;
  const ask: Advisor = async (...args) => {
    if (!advisor) return NO_EDIT;
    try {
      return await advisor(...args);
    } catch (error) {
      // Everything works without the model, only less neatly.
      advisorError = error instanceof Error ? error.message : String(error);
      return NO_EDIT;
    }
  };
  const extra = () => (advisorError ? { advisorError } : {});

  onStage?.('check');
  let plan = buildPlan(journal);
  let judgement = await run(plan, 'check');

  const tried = new Set<string>();
  for (let attempt = 0; attempt < MAX_REPAIRS && judgement.reason === 'step-failed'; attempt++) {
    onStage?.('repair');
    const { stepId, detail = '' } = judgement as Judgement & { stepId: string };
    tried.add(pickKey(plan, stepId));
    const { picks } = attempt === 0 ? await ask(plan, { stepId, error: detail }) : NO_EDIT;
    const advised = applyEdit(plan, { ...NO_EDIT, picks });
    const next = tried.has(pickKey(advised, stepId)) ? otherLocator(plan, stepId, tried) : advised;
    if (!next) break;
    plan = next;
    judgement = await run(plan, 'repair');
  }

  if (judgement.verdict === 'not-reproduced') {
    onStage?.('timing');
    // One pause before the check first: a pause at every step makes a slow and noisy test.
    for (const slow of [withLateCheck, withRecordedTiming]) {
      const timed = slow(plan, journal);
      const again = await run(timed, 'timing');
      if (again.verdict !== 'reproduced') continue;
      plan = timed;
      judgement = again;
      break;
    }
  }

  if (judgement.reason === 'step-failed') {
    // Not the locator then. A window that is still opening swallows a click that comes too early.
    onStage?.('timing');
    const timed = withRecordedTiming(buildPlan(journal), journal);
    const again = await run(timed, 'timing');
    if (again.verdict === 'reproduced') {
      plan = timed;
      judgement = again;
    }
  }

  if (judgement.verdict !== 'reproduced') {
    return { plan, judgement, confirmed: false, shortening: 'skipped', ...extra() };
  }

  const repeat = async (candidate: Plan, stage: Stage) => {
    const more = await Promise.all(Array.from({ length: repeats }, () => run(candidate, stage)));
    return combine([{ verdict: 'reproduced', reason: 'same-value' }, ...more]);
  };

  onStage?.('repeat');
  const steady = await repeat(plan, 'repeat');
  if (steady.verdict !== 'reproduced') {
    return { plan, judgement: steady, confirmed: false, shortening: 'skipped', ...extra() };
  }

  onStage?.('shorten');
  // Worth trusting as an oracle only if it is green for this very plan.
  const fixedWorks = runFixed
    ? (await runFixed(plan, 'confirm')).verdict === 'not-reproduced'
    : false;
  const advice = await ask(plan);
  const shorter = await minimize(
    plan,
    {
      check: (candidate) => run(candidate, 'shorten'),
      ...(watch ? { watch } : {}),
      ...(runFixed && fixedWorks
        ? { control: (candidate: Plan) => runFixed(candidate, 'shorten') }
        : {}),
    },
    { hints: advice.drop, maxRuns: maxShortenRuns, parallel },
  );

  let shortening: PipelineResult['shortening'] = shorter.outcome;
  if (shorter.outcome === 'shortened') {
    if ((await repeat(shorter.plan, 'repeat')).verdict === 'reproduced') plan = shorter.plan;
    else shortening = 'skipped';
  }

  // Names only: they cannot change what the test does.
  plan = applyEdit(plan, { ...NO_EDIT, titles: advice.titles });
  const doubted = shorter.untested.filter((id) => advice.drop.includes(id));
  return {
    plan,
    judgement,
    confirmed: fixedWorks,
    shortening,
    ...(doubted.length > 0 ? { doubted } : {}),
    ...extra(),
  };
}
