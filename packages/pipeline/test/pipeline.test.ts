import { compilePlan, type Candidate, type Journal, type Judgement, type Plan } from '@rtt/core';
import { describe, expect, it, vi } from 'vitest';
import { chatAdvisor, processRecording, type Advisor } from '../src/index.ts';

const target = (name: string, ...more: Candidate[]) => ({
  candidates: [
    { by: 'role' as const, role: 'button', name, matches: 1, index: 0 },
    ...more,
  ] as Candidate[],
});

/** Steps are named after what they do, so that a fake site can react to them. */
function journal(...names: string[]): Journal {
  return {
    version: 1,
    title: 'Bug',
    viewport: { width: 1000, height: 700 },
    steps: [
      { id: 'open', at: 0, kind: 'navigate', url: 'http://localhost/' },
      ...names.map((name, index) =>
        name.startsWith('type')
          ? {
              id: name,
              at: 500 * (index + 1),
              kind: 'fill' as const,
              target: target(name),
              value: { text: name },
            }
          : { id: name, at: 500 * (index + 1), kind: 'click' as const, target: target(name) },
      ),
    ],
    assertion: { check: 'count', target: target('x'), expected: 0, observed: 1 },
    assertedAt: 9_000,
  };
}

const red: Judgement = { verdict: 'reproduced', reason: 'same-value' };
const green: Judgement = { verdict: 'not-reproduced', reason: 'passed' };
const ids = (plan: Plan) => plan.steps.map((step) => step.id);
const site = (visible: (steps: string[]) => boolean) =>
  vi.fn(async (plan: Plan) => (visible(ids(plan)) ? red : green));

/** The wrong value shows up after this step. */
const appearsAfter = (id: string) => async (plan: Plan) => {
  const index = ids(plan).indexOf(id);
  return ids(plan).map((_, position) => position >= index);
};
const watch = appearsAfter('last');

describe('shortening', () => {
  it('leaves only the steps the bug needs', async () => {
    const run = site((steps) => steps.includes('type-a') && steps.includes('c'));
    const result = await processRecording({
      journal: journal('n1', 'type-a', 'n2', 'n3', 'c', 'n4', 'n5', 'last'),
      run,
      watch,
    });
    expect(ids(result.plan)).toEqual(['open', 'type-a', 'c', 'last']);
    expect(result.shortening).toBe('shortened');
  });

  it('touches nothing when the page looks wrong from the start', async () => {
    const run = site(() => true);
    const recorded = journal('type-a', 'save', 'last');
    const result = await processRecording({ journal: recorded, run, watch: appearsAfter('open') });
    expect(ids(result.plan)).toEqual(['open', 'type-a', 'save', 'last']);
    expect(result.shortening).toBe('cannot-tell');
  });

  it('keeps everything after the moment when the value appeared', async () => {
    const run = site((steps) => steps.includes('b'));
    const recorded = journal('noise', 'b', 'maybe', 'last');
    const result = await processRecording({ journal: recorded, run, watch: appearsAfter('b') });
    expect(ids(result.plan)).toEqual(['open', 'b', 'maybe', 'last']);
  });

  it('does not call a test minimal when some steps were never tried', async () => {
    const run = site((steps) => steps.includes('b'));
    const recorded = journal('b', 'maybe', 'last');
    const result = await processRecording({ journal: recorded, run, watch: appearsAfter('b') });
    expect(result.shortening).toBe('cannot-tell');
  });

  it('shortens such a bug when a fixed version is there to compare with', async () => {
    const result = await processRecording({
      journal: journal('noise', 'type-a', 'save', 'last'),
      run: site(() => true),
      runFixed: site((steps) => !(steps.includes('type-a') && steps.includes('save'))),
    });
    expect(ids(result.plan)).toEqual(['open', 'type-a', 'save', 'last']);
    expect(result).toMatchObject({ shortening: 'shortened', confirmed: true });
  });

  it('stays within the budget', async () => {
    const run = site((steps) => steps.length > 30);
    await processRecording({
      journal: journal(...Array.from({ length: 40 }, (_, index) => `s${index}`)),
      run,
      watch,
      maxShortenRuns: 10,
    });
    // One check, two repeats, the budget (one batch may go over by a run), two last repeats.
    expect(run.mock.calls.length).toBeLessThanOrEqual(16);
  });
});

describe('recovery', () => {
  it('repeats the recorded timing when the quick run is green', async () => {
    const run = vi.fn(async (plan: Plan) => (plan.assertionPause ? red : green));
    const result = await processRecording({ journal: journal('a', 'b'), run });
    expect(result.judgement.verdict).toBe('reproduced');
    expect(result.plan.assertionPause).toBeGreaterThan(0);
  });

  it('adds a single pause when that is enough, and all of them when it is not', async () => {
    const pauses = (plan: Plan) => plan.steps.filter((step) => step.pause).length;
    const late = vi.fn(async (plan: Plan) => (plan.assertionPause ? red : green));
    const first = await processRecording({ journal: journal('a', 'b'), run: late });
    expect(pauses(first.plan)).toBe(0);
    const race = vi.fn(async (plan: Plan) => (pauses(plan) > 0 ? red : green));
    const second = await processRecording({ journal: journal('a', 'b'), run: race });
    expect(second.judgement.verdict).toBe('reproduced');
  });

  it('tries another locator when a step fails', async () => {
    const recorded = journal('a', 'b');
    const css: Candidate = { by: 'css', value: '#b', matches: 1, index: 0 };
    Object.assign(recorded.steps[2]!, { target: target('b', css) });
    const run = vi.fn(async (plan: Plan): Promise<Judgement> =>
      compilePlan(plan).includes('css=#b')
        ? red
        : { verdict: 'broken', reason: 'step-failed', stepId: 'b' },
    );
    const result = await processRecording({ journal: recorded, run });
    expect(result.judgement.verdict).toBe('reproduced');
  });

  it('repeats the recorded timing when a step fails whatever the locator is', async () => {
    const run = vi.fn(async (plan: Plan): Promise<Judgement> =>
      plan.steps.some((step) => step.pause)
        ? red
        : { verdict: 'broken', reason: 'step-failed', stepId: 'b' },
    );
    const result = await processRecording({ journal: journal('a', 'b'), run });
    expect(result.judgement.verdict).toBe('reproduced');
  });

  it('reports a bug that comes and goes', async () => {
    let calls = 0;
    const run = vi.fn(async () => (++calls % 2 ? red : green));
    const result = await processRecording({ journal: journal('a', 'b'), run });
    expect(result.judgement.verdict).toBe('flaky');
  });
});

describe('advisor', () => {
  const recorded = journal('type-a', 'noise', 'c', 'last');
  const run = () => site((steps) => steps.includes('type-a') && steps.includes('c'));

  it('cannot remove a step the bug needs', async () => {
    const advisor: Advisor = async () => ({ drop: ['type-a', 'c'], titles: [], picks: [] });
    const result = await processRecording({ journal: recorded, run: run(), watch, advisor });
    expect(ids(result.plan)).toEqual(['open', 'type-a', 'c', 'last']);
  });

  it('is only quoted when runs cannot tell', async () => {
    const drop = ['maybe', 'b', 'made-up'];
    const result = await processRecording({
      journal: journal('b', 'maybe', 'last'),
      run: site((steps) => steps.includes('b')),
      watch: appearsAfter('b'),
      advisor: async () => ({ drop, titles: [], picks: [] }),
    });
    expect(ids(result.plan)).toEqual(['open', 'b', 'maybe', 'last']);
    // Runs have proved that `b` is needed, so there is nothing to doubt.
    expect(result.doubted).toEqual(['maybe']);
  });

  it('renames steps', async () => {
    const advisor: Advisor = async () => ({
      drop: ['noise'],
      titles: [{ id: 'c', title: 'Open the deal' }],
      picks: [],
    });
    const result = await processRecording({ journal: recorded, run: run(), watch, advisor });
    expect(result.plan.steps[2]?.title).toBe('Open the deal');
  });

  it('is not required to work', async () => {
    const advisor = chatAdvisor({
      baseUrl: 'http://llm/v1',
      model: 'm',
      fetch: async () => new Response('no', { status: 500 }),
    });
    const result = await processRecording({ journal: recorded, run: run(), watch, advisor });
    expect(ids(result.plan)).toEqual(['open', 'type-a', 'c', 'last']);
    expect(result.advisorError).toContain('500');
  });

  it('waits when the service asks to', async () => {
    let calls = 0;
    const advisor = chatAdvisor({
      baseUrl: 'http://llm/v1',
      model: 'm',
      fetch: async () => {
        calls += 1;
        if (calls === 1)
          return new Response('', { status: 429, headers: { 'retry-after': '0.01' } });
        return Response.json({ choices: [{ message: { content: '{"drop":["noise"]}' } }] });
      },
    });
    const result = await processRecording({ journal: recorded, run: run(), watch, advisor });
    expect(calls).toBe(2);
    expect(result.advisorError).toBeUndefined();
  });

  it('sends no made-up or masked values and checks the answer', async () => {
    let body = '';
    const advisor = chatAdvisor({
      baseUrl: 'http://llm/v1/',
      model: 'm',
      fetch: async (_url, init) => {
        body = String(init?.body);
        const content = JSON.stringify({ drop: 'everything' });
        return Response.json({ choices: [{ message: { content } }] });
      },
    });
    const masked = journal('type-a', 'last');
    Object.assign(masked.steps[1]!, { value: { alias: 'v1', shape: '999-99-9999' } });
    const result = await processRecording({ journal: masked, run: site(() => true), advisor });
    expect(body).not.toContain('999-99');
    expect(result.advisorError).toBeDefined();
  });
});
