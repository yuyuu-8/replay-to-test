import { expect, test } from '@playwright/test';
import { buildPlan, compilePlan, withRecordedTiming } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import { record, run, withoutBug } from './record.ts';

for (const bug of Object.keys(SCENARIOS) as BugId[]) {
  test(`${bug}: the generated test fails with the bug and passes without it`, async ({
    page,
  }, info) => {
    const journal = await record(page, bug);
    let plan = buildPlan(journal);
    // The two runs do not depend on each other.
    let [withBug, control] = await Promise.all([run(plan), run(withoutBug(plan))]);
    if (withBug.verdict === 'not-reproduced') {
      info.annotations.push({ type: 'timing', description: 'needed the recorded timing' });
      plan = withRecordedTiming(plan, journal);
      [withBug, control] = await Promise.all([run(plan), run(withoutBug(plan))]);
    }
    await info.attach('journal', { body: JSON.stringify(journal, null, 2) });
    const code = compilePlan(plan);
    expect(withBug, code).toMatchObject({ verdict: 'reproduced' });
    expect(control, code).toMatchObject({ verdict: 'not-reproduced' });
  });
}
