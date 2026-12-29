import { expect, test } from '@playwright/test';
import type { BugId } from '../src/bugs';
import { SCENARIOS } from './scenarios';

for (const [bug, scenario] of Object.entries(SCENARIOS) as [BugId, (typeof SCENARIOS)[BugId]][]) {
  test(`${bug}: works with the bug off`, async ({ page }) => {
    await page.goto('/');
    await scenario.steps(page);
    await scenario.expected(page);
  });

  test(`${bug}: is visible with the bug on`, async ({ page }) => {
    await page.goto(`/?bugs=${bug}`);
    await scenario.steps(page);
    // `matcherResult.actual` is missing when the element was not found: that would be
    // a broken scenario, not a visible bug.
    const failure = await scenario.expected(page).then(
      () => null,
      (error: { matcherResult?: { actual?: unknown } }) => error,
    );
    expect(failure, 'the final check should fail').not.toBeNull();
    expect(failure?.matcherResult?.actual, String(failure)).toBeDefined();
  });
}
