import { literal, locatorCode } from './locator.ts';
import { picked } from './plan.ts';
import {
  planSchema,
  type Plan,
  type PlanAssertion,
  type PlanStep,
  type TypedValue,
} from './schema.ts';
import { syntheticValue } from './synthetic.ts';

const typed = (value: TypedValue) =>
  literal('text' in value ? value.text : syntheticValue(value.shape));

function action(step: PlanStep): string {
  if (step.kind === 'goto') return `await page.goto(${literal(step.path)});`;
  const locator = locatorCode(picked(step.target));
  switch (step.kind) {
    case 'click':
      return `await ${locator}.click();`;
    case 'dblclick':
      return `await ${locator}.dblclick();`;
    case 'fill': {
      if (step.keyDelay === undefined) return `await ${locator}.fill(${typed(step.value)});`;
      const options = step.keyDelay > 0 ? `, { delay: ${step.keyDelay} }` : '';
      return [
        `const field = ${locator};`,
        // A window takes the focus once it has opened, and the rest of the keys would be lost.
        `await field.click({ trial: true });`,
        `await field.clear();`,
        `await field.pressSequentially(${typed(step.value)}${options});`,
      ].join('\n    ');
    }
    case 'press':
      return `await ${locator}.press(${literal(step.key)});`;
    case 'check':
      return `await ${locator}.setChecked(${step.checked});`;
    case 'select':
      return `await ${locator}.selectOption({ label: ${literal(step.option)} });`;
    case 'hover':
      return `await ${locator}.hover();`;
    case 'scroll':
      return `await ${locator}.evaluate((list) => list.scrollTo(0, ${step.top}));`;
  }
}

function check(assertion: PlanAssertion): string {
  const candidate = picked(assertion.target);
  const target = `await expect(${locatorCode(candidate, { all: assertion.check === 'count' })})`;
  switch (assertion.check) {
    case 'text':
      return `${target}.toHaveText(${literal(assertion.expected)});`;
    case 'value':
      return `${target}.toHaveValue(${literal(assertion.expected)});`;
    case 'count':
      return `${target}.toHaveCount(${assertion.expected});`;
    case 'hidden':
      return `${target}.toBeHidden();`;
    case 'enabled':
      return `${target}.${assertion.expected ? 'toBeEnabled' : 'toBeDisabled'}();`;
    case 'checked':
      if (assertion.className) {
        return `${target}${assertion.expected ? '' : '.not'}.toContainClass(${literal(assertion.className)});`;
      }
      return `${target}.toBeChecked({ checked: ${assertion.expected} });`;
  }
}

/** The final check turned around: true while the page shows the wrong value from the recording. */
function mirror(assertion: PlanAssertion): string {
  const candidate = picked(assertion.target);
  const target = `expect(${locatorCode(candidate, { all: assertion.check === 'count' })})`;
  switch (assertion.check) {
    case 'text':
      return `${target}.toHaveText(${literal(assertion.observed)}, options)`;
    case 'value':
      return `${target}.toHaveValue(${literal(assertion.observed)}, options)`;
    case 'count':
      return `${target}.toHaveCount(${assertion.observed}, options)`;
    case 'hidden':
      return `${target}.toBeVisible(options)`;
    case 'enabled':
      return `${target}.${assertion.expected ? 'toBeDisabled' : 'toBeEnabled'}(options)`;
    case 'checked':
      if (assertion.className) {
        return `${target}${assertion.expected ? '.not' : ''}.toContainClass(${literal(assertion.className)}, options)`;
      }
      return `${target}.toBeChecked({ checked: ${!assertion.expected}, ...options })`;
  }
}

export function assertionTitle(assertion: PlanAssertion): string {
  switch (assertion.check) {
    case 'text':
    case 'value':
      return assertion.expected === '' ? 'Expect it to be empty' : `Expect “${assertion.expected}”`;
    case 'count':
      return `Expect ${assertion.expected} of them`;
    case 'hidden':
      return 'Expect it not to be shown';
    case 'enabled':
      return `Expect it to be ${assertion.expected ? 'enabled' : 'disabled'}`;
    case 'checked':
      return `Expect it to be ${assertion.expected ? 'checked' : 'unchecked'}`;
  }
}

export interface CompileOptions {
  /** Where `test` and `expect` come from. The runner swaps in versions that report details. */
  from?: string;
  /** Also look for the wrong value after every step. Needs `watch` from the runner's module. */
  watch?: boolean;
}

const pauseCode = (ms: number | undefined) => (ms ? `    await page.waitForTimeout(${ms});\n` : '');

function before(step: PlanStep): string {
  const wait = step.waitFor
    ? `    await expect(${locatorCode(picked(step.waitFor))}).toBeVisible();\n`
    : '';
  return wait + pauseCode(step.pause);
}

/** Every string from the recording goes through `literal`, so the output cannot run foreign code. */
export function compilePlan(
  input: Plan,
  { from = '@playwright/test', watch = false }: CompileOptions = {},
): string {
  const plan = planSchema.parse(input);
  const steps = plan.steps.map(
    (step) =>
      `  await test.step(${literal(step.title)}, async () => {\n${before(step)}    ${action(step)}\n  });${watch ? `\n  await watch((options) => ${mirror(plan.assertion)});` : ''}`,
  );
  const { width, height } = plan.viewport;
  const { clock } = plan;
  const use = [
    `viewport: { width: ${width}, height: ${height} }`,
    ...(clock?.timezone ? [`timezoneId: ${literal(clock.timezone)}`] : []),
  ];
  const today = clock
    ? `  // The day picked in the calendar depends on the current date.
  await page.clock.install({ time: ${literal(new Date(clock.time).toISOString())} });\n\n`
    : '';
  return `import { expect, test${watch ? ', watch' : ''} } from ${literal(from)};

test.use({ ${use.join(', ')} });

test(${literal(plan.title)}, async ({ page }) => {
${today}${steps.join('\n\n')}

  await test.step(${literal(assertionTitle(plan.assertion).slice(0, 300))}, async () => {
${pauseCode(plan.assertionPause)}    ${check(plan.assertion)}
  });
});
`;
}
