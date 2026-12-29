import { expect, test, type Page } from '@playwright/test';
import { BUGS, type BugId } from '../src/app/bugs';
import { SCENARIOS } from './scenarios';

async function check(page: Page, bug: BugId) {
  const { wrong, expectation } = SCENARIOS[bug];
  const element = expect(wrong(page));
  switch (expectation.check) {
    case 'text':
      return element.toHaveText(expectation.expected);
    case 'value':
      return element.toHaveValue(expectation.expected);
    case 'hidden':
      return element.toBeHidden();
    case 'enabled':
      return element.toBeEnabled();
    case 'checked':
      // The switch of ng-zorro has no other sign of its state.
      return element.toContainClass('ant-switch-checked');
  }
}

for (const bug of Object.keys(BUGS) as BugId[]) {
  test(`${bug} is off by default`, async ({ page }) => {
    await page.goto('/?bugs=');
    await SCENARIOS[bug].steps(page);
    await check(page, bug);
  });

  test(`${bug} can be turned on`, async ({ page }) => {
    await page.goto(`/?bugs=${bug}`);
    await SCENARIOS[bug].steps(page);
    await expect(check(page, bug)).rejects.toThrow();
  });
}
