import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import {
  applyEdit,
  buildPlan,
  combine,
  compilePlan,
  judge,
  literal,
  pickCandidate,
  planSchema,
  syntheticValue,
  withRecordedTiming,
  type Candidate,
  type Journal,
  type RunResult,
} from '../src/index.ts';

const one = { matches: 1, index: 0 };
const button = (name: string): Candidate => ({ by: 'role', role: 'button', name, ...one });
const label = (value: string): Candidate => ({ by: 'label', value, ...one });
const inRow = (hasText: string) => ({ role: 'row' as const, hasText });

function journal(patch: Partial<Journal> = {}): Journal {
  return {
    version: 1,
    title: 'The amount is not updated',
    viewport: { width: 1280, height: 720 },
    steps: [
      { id: 's1', at: 0, kind: 'navigate', url: 'http://localhost:4310/?bugs=x' },
      { id: 's2', at: 900, kind: 'click', target: { candidates: [button('Edit')] } },
      { id: 's3', at: 1500, kind: 'click', target: { candidates: [label('Amount')] } },
      {
        id: 's4',
        at: 1600,
        kind: 'fill',
        target: { candidates: [label('Amount')] },
        value: { text: '47,000' },
        keyDelay: 80,
        reformatted: true,
      },
      { id: 's5', at: 3000, kind: 'click', target: { candidates: [button('Save')] } },
    ],
    assertion: {
      check: 'text',
      expected: '$47,000',
      observed: '$45,000',
      target: {
        candidates: [
          { by: 'text', value: '$45,000', ...one },
          { by: 'role', role: 'cell', matches: 6, index: 4, within: inRow('Northside Auto') },
        ],
      },
    },
    assertedAt: 4200,
    ...patch,
  };
}

function result(patch: Partial<RunResult> = {}): RunResult {
  const plan = buildPlan(journal());
  return {
    steps: plan.steps.map((step) => ({ id: step.id, passed: true, durationMs: 1 })),
    assertion: { passed: false, durationMs: 1, actual: '$45,000' },
    ...patch,
  };
}

describe('literal', () => {
  it.each([
    `'; process.exit(1); //`,
    '`${process.env.HOME}`',
    'back\\slash \\\' and "quotes"',
    'line\nbreak \u2028 \u2029 \0 </script>',
    '\\',
    "\\'",
  ])('round-trips %j', (value) => {
    // Evaluating our own literal is the point of the test.
    expect(new Function(`return ${literal(value)}`)()).toBe(value);
  });
});

describe('pickCandidate', () => {
  it('prefers a unique weak locator to an ambiguous strong one', () => {
    const candidates: Candidate[] = [
      { by: 'role', role: 'button', name: 'Edit', matches: 5, index: 2 },
      { by: 'css', value: '#edit-3', ...one },
    ];
    expect(pickCandidate({ candidates })).toBe(1);
  });

  it('prefers a named row to a CSS path', () => {
    const candidates: Candidate[] = [
      { by: 'css', value: 'tr:nth-child(3) button', ...one },
      { by: 'role', role: 'button', name: 'Edit', ...one, within: inRow('Northside Auto') },
    ];
    expect(pickCandidate({ candidates })).toBe(1);
  });
});

describe('buildPlan', () => {
  it('drops the click that only focuses a field', () => {
    expect(buildPlan(journal()).steps.map((step) => step.id)).toEqual(['s1', 's2', 's4', 's5']);
  });

  it('does not look for the checked element by its wrong text', () => {
    const { target } = buildPlan(journal()).assertion;
    expect(target.candidates).toHaveLength(1);
    expect(target.candidates[0]).toMatchObject({ by: 'role', role: 'cell' });
  });

  it('refuses when nothing but the wrong text identifies the element', () => {
    const { assertion } = journal();
    const candidates = assertion.target.candidates.slice(0, 1);
    const broken = { ...assertion, target: { candidates } } as Journal['assertion'];
    expect(() => buildPlan(journal({ assertion: broken }))).toThrow(/wrong text/);
  });

  it('skips page loads caused by a click but keeps typed addresses', () => {
    const steps = [
      ...journal().steps,
      {
        id: 's6',
        at: 3100,
        kind: 'navigate' as const,
        url: 'http://localhost:4310/a',
        causedBy: 's5',
      },
      { id: 's7', at: 3900, kind: 'navigate' as const, url: 'http://localhost:4310/b?x=1' },
    ];
    const gotos = buildPlan(journal({ steps })).steps.filter((step) => step.kind === 'goto');
    expect(gotos.map((step) => step.path)).toEqual(['/?bugs=x', '/b?x=1']);
  });
});

describe('leaving the page', () => {
  const leave = (appeared?: Candidate[]) => {
    const steps: Journal['steps'] = [
      ...journal().steps,
      {
        id: 's6',
        at: 3800,
        kind: 'click',
        target: { candidates: [button('Deals')] },
        ...(appeared ? { appeared: { candidates: appeared } } : {}),
      },
      { id: 's7', at: 3900, kind: 'navigate', url: 'http://localhost:4310/', causedBy: 's6' },
    ];
    return buildPlan(journal({ steps }));
  };

  it('waits for the message the tester saw', () => {
    const plan = leave([{ by: 'text', value: 'Saved', ...one }]);
    expect(plan.steps.at(-1)?.pause).toBeUndefined();
    expect(compilePlan(plan)).toContain(
      "await expect(page.getByText('Saved', { exact: true })).toBeVisible();",
    );
  });

  it('keeps a pause when there was no message', () => {
    expect(leave().steps.at(-1)?.pause).toBe(800);
  });
});

describe('withRecordedTiming', () => {
  it('adds pauses and typing speed', () => {
    const plan = withRecordedTiming(buildPlan(journal()), journal());
    expect(plan.steps.map((step) => step.pause)).toEqual([undefined, 900, 700, 1400]);
    expect(plan.steps[2]).toMatchObject({ keyDelay: 80 });
    expect(plan.assertionPause).toBe(1200);
  });
});

describe('applyEdit', () => {
  const plan = buildPlan(journal());
  const edit = { drop: [], titles: [], picks: [] };

  it('never drops the first step, the last step or the check', () => {
    const edited = applyEdit(plan, { ...edit, drop: plan.steps.map((step) => step.id) });
    expect(edited.steps.map((step) => step.id)).toEqual(['s1', 's5']);
    expect(edited.assertion).toEqual(plan.assertion);
  });

  it('ignores a locator that does not exist', () => {
    expect(applyEdit(plan, { ...edit, picks: [{ id: 's2', pick: 9 }] })).toEqual(plan);
  });
});

describe('compilePlan', () => {
  it('writes a readable test', () => {
    expect(compilePlan(buildPlan(journal()))).toMatchSnapshot();
  });

  it('keeps hostile strings inside literals', () => {
    const evil = `x'); require('child_process').execSync('id'); ('\u2028*/ \${1}`;
    const steps = journal().steps.map((step) =>
      step.kind === 'click' ? { ...step, target: { candidates: [button(evil)] } } : step,
    );
    const code = compilePlan(buildPlan(journal({ title: evil, steps })));
    const source = ts.createSourceFile('t.ts', code, ts.ScriptTarget.ES2022, true);
    const identifiers = new Set<string>();
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) identifiers.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(identifiers).not.toContain('require');
    expect(identifiers).not.toContain('execSync');
    expect((source as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics).toEqual([]);
  });

  it('rejects a plan that opens another site', () => {
    const plan = buildPlan(journal());
    const steps = [{ ...plan.steps[0]!, path: '//evil.example/' }, ...plan.steps.slice(1)];
    expect(planSchema.safeParse({ ...plan, steps }).success).toBe(false);
  });

  it('makes up a value of the same shape', () => {
    expect(syntheticValue('999-99-9999')).toMatch(/^\d{3}-\d{2}-\d{4}$/);
  });
});

describe('judge', () => {
  const plan = buildPlan(journal());

  it('needs the same wrong value', () => {
    expect(judge(plan, result()).verdict).toBe('reproduced');
    const other = result({ assertion: { passed: false, durationMs: 1, actual: '$0' } });
    expect(judge(plan, other)).toMatchObject({ verdict: 'broken', reason: 'different-value' });
  });

  it('does not take a missing element for the bug', () => {
    const missing = result({ assertion: { passed: false, durationMs: 1 } });
    expect(judge(plan, missing)).toMatchObject({ verdict: 'broken', reason: 'element-missing' });
  });

  it('tells a failed step from a site that does not open', () => {
    const steps = result().steps;
    const fail = (index: number) =>
      judge(plan, {
        steps: steps.slice(0, index + 1).map((s, i) => ({ ...s, passed: i < index })),
      });
    expect(fail(0).verdict).toBe('infrastructure-error');
    expect(fail(1)).toMatchObject({ verdict: 'broken', stepId: 's2' });
  });

  it('calls disagreeing runs flaky', () => {
    const passed = judge(plan, result({ assertion: { passed: true, durationMs: 1 } }));
    expect(passed.verdict).toBe('not-reproduced');
    expect(combine([judge(plan, result()), passed]).verdict).toBe('flaky');
  });
});

describe('pages without roles and labels', () => {
  const css = (value: string, patch: Partial<Candidate> = {}) =>
    ({ by: 'css', value, ...one, ...patch }) as Candidate;
  const price = css('input', { within: { css: '.field', hasText: 'Price' } });

  it('finds a field by the text next to it', () => {
    const target = { candidates: [css('.ant-input'), price] };
    const recorded = journal();
    recorded.steps[1] = { id: 's2', at: 900, kind: 'click', target };
    const plan = buildPlan(recorded);
    expect(plan.steps[1]!.title).toBe('Click “Price”');
    expect(compilePlan(plan)).toContain(
      "page.locator('css=.field').filter({ hasText: 'Price' }).locator('css=input').click()",
    );
  });

  it('refuses to check that a place is empty', () => {
    const hidden = (...candidates: Candidate[]) =>
      buildPlan(journal({ assertion: { check: 'hidden', target: { candidates } } }));
    expect(() => hidden(css('table > tr:nth-of-type(3)'), css('tbody td'))).toThrow(/place/);
    expect(hidden(css('tr:nth-of-type(3)'), css('.hint')).assertion.target.candidates).toEqual([
      css('.hint'),
    ]);
  });

  it('refuses to pick an item of a long list by its number', () => {
    const recorded = journal();
    const list = { candidates: [css('.list')] };
    const item = { candidates: [css('.list > li:nth-of-type(8)')] };
    recorded.steps.push(
      { id: 's6', at: 3100, kind: 'scroll', target: list, top: 560 },
      { id: 's7', at: 3200, kind: 'click', target: item },
    );
    expect(() => buildPlan(recorded)).toThrow(/long list/);
  });

  it('sets the date only for tests that use a calendar', () => {
    const recorded = journal({ startedAt: Date.UTC(2026, 2, 10), timezone: 'Europe/Minsk' });
    expect(compilePlan(buildPlan(recorded))).not.toContain('clock');
    recorded.steps[1] = { ...recorded.steps[1]!, calendar: true } as Journal['steps'][number];
    const code = compilePlan(buildPlan(recorded));
    expect(code).toContain("page.clock.install({ time: '2026-03-10T00:00:00.000Z' })");
    expect(code).toContain("timezoneId: 'Europe/Minsk'");
  });

  it('reads the state of a switch from its class', () => {
    const target = { candidates: [css('.ant-switch')] };
    const className = 'ant-switch-checked';
    const plan = buildPlan(
      journal({ assertion: { check: 'checked', target, expected: true, className } }),
    );
    const steps = plan.steps.map(({ id }) => ({ id, passed: true, durationMs: 1 }));
    const seen = (actual: string) =>
      judge(plan, { steps, assertion: { passed: false, durationMs: 1, actual } }).verdict;
    expect(compilePlan(plan)).toContain(".toContainClass('ant-switch-checked')");
    expect(seen('ant-switch')).toBe('reproduced');
    expect(seen('ant-switch ant-switch-checked')).toBe('broken');
  });
});
