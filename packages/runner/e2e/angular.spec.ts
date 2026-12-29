import { expect, test } from '@playwright/test';
import {
  buildPlan,
  compilePlan,
  PlanError,
  withLateCheck,
  type Journal,
  type Plan,
} from '@rtt/core';
import type { BugId } from '@rtt/demo-angular/bugs';
import { SCENARIOS } from '@rtt/demo-angular/scenarios';
import { recordStory, run, withoutBug, type Story } from './record.ts';

// The same loop on a page made of ng-zorro and PrimeNG parts: few roles and labels, menus that
// open under the mouse, lists that keep only visible options in the page, input masks.
test.use({ baseURL: 'http://localhost:4320' });

const BUGS = Object.keys(SCENARIOS) as BugId[];

function story(bug: BugId, patch: Partial<Story> = {}): Story {
  const { wrong, ...scenario } = SCENARIOS[bug];
  return { title: bug, url: `/?bugs=${bug}`, element: wrong, ...scenario, ...patch };
}

async function expectSound(plan: Plan, journal: Journal) {
  const both = (it: Plan) => Promise.all([run(it), run(withoutBug(it))]);
  let [withBug, control] = await both(plan);
  if (withBug.verdict === 'not-reproduced') {
    [withBug, control] = await both(withLateCheck(plan, journal));
  }
  const report = `${compilePlan(plan)}\n${JSON.stringify({ withBug, control }, null, 2)}`;
  expect(withBug, report).toMatchObject({ verdict: 'reproduced' });
  expect(control, report).toMatchObject({ verdict: 'not-reproduced' });
}

const HOVERS: BugId[] = ['archive-wrong-row', 'total-not-updated', 'tooltip-stale'];

for (const bug of BUGS) {
  test(`${bug}: the test fails with the bug and passes without it`, async ({ page }, info) => {
    const journal = await recordStory(page, story(bug));
    await info.attach('journal', { body: JSON.stringify(journal, null, 2) });
    const plan = buildPlan(journal);
    const code = compilePlan(plan);
    // A path by numbers breaks with the next change of the page, and tells the reader nothing.
    expect(code).not.toContain('nth-of-type');
    expect(code.match(/\.hover\(\)/g) ?? [], code).toHaveLength(HOVERS.includes(bug) ? 1 : 0);
    await expectSound(plan, journal);
  });
}

test('a day picked in the calendar stays the same in another month', async ({ page }) => {
  const startedAt = new Date(2026, 2, 10, 12).getTime();
  await page.clock.install({ time: startedAt });
  const expected = 'Mar 17, 2026';
  const recorded = await recordStory(
    page,
    story('due-date-shifted', { expectation: { check: 'text', expected } }),
  );
  const journal = { ...recorded, startedAt };
  await expectSound(buildPlan(journal), journal);
});

test.describe('strict privacy', () => {
  // Not here: `price-loses-cents` and `tooltip-stale`. The page works out what it shows from the
  // typed number, and with a made-up number the recorded result cannot come out.
  const possible: BugId[] = [
    'due-date-shifted',
    'phone-lost-on-tab',
    'tag-removes-all',
    'switch-not-saved',
    'total-not-updated',
    'clear-ignored',
    'card-stays-active',
  ];
  for (const bug of possible) {
    test(`${bug}: works without texts of the page`, async ({ page }) => {
      const journal = await recordStory(page, story(bug, { privacy: 'strict' }));
      const { assertion, ...rest } = journal;
      // What the tester says about the problem is written down on purpose, the rest is not.
      expect(JSON.stringify([rest, assertion.target])).not.toMatch(
        /Mira|Olsen|Becker|Quinn|Fiona|Cole|010-2030/,
      );
      await expectSound(buildPlan(journal), journal);
    });
  }

  // Only the place of the element is known, and another element would be found there.
  for (const bug of ['archive-wrong-row', 'page-not-reset', 'mechanic-mixed-up'] as const) {
    test(`${bug}: is refused`, async ({ page }) => {
      const journal = await recordStory(page, story(bug, { privacy: 'strict' }));
      expect(() => buildPlan(journal)).toThrow(PlanError);
    });
  }
});
