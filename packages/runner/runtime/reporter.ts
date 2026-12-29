import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  FullResult,
  Reporter,
  TestCase,
  TestError,
  TestResult,
} from '@playwright/test/reporter';

const ACTUAL = 'rtt.actual';
// eslint-disable-next-line no-control-regex
const COLORS = /\u001b\[[0-9;]*m/g;

const message = (error: TestError | undefined) =>
  (error?.message ?? error?.value ?? '').replace(COLORS, '').slice(0, 4_000);

/** Writes what happened in the order of the plan: the host knows which step is which. */
export default class ResultReporter implements Reporter {
  private errors: string[] = [];
  private outcome: unknown = null;

  onError(error: TestError) {
    this.errors.push(message(error));
  }

  onTestEnd(_test: TestCase, result: TestResult) {
    const actual = result.annotations.findLast((item) => item.type === ACTUAL)?.description;
    const seen = result.annotations.filter((item) => item.type === 'rtt.seen');
    this.outcome = {
      seen: seen.map((item) => item.description === 'true'),
      steps: result.steps
        .filter((step) => step.category === 'test.step')
        .map((step) => ({
          passed: !step.error,
          durationMs: Math.round(step.duration),
          ...(step.error ? { error: message(step.error) } : {}),
        })),
      ...(actual === undefined ? {} : { actual: JSON.parse(actual) as unknown }),
      // Failures outside of any step: the browser did not start, a fixture broke.
      errors: result.errors.map(message),
      status: result.status,
    };
  }

  onEnd(result: FullResult) {
    const report = { outcome: this.outcome, errors: this.errors, status: result.status };
    writeFileSync(join(process.env.RTT_OUT!, 'result.json'), JSON.stringify(report));
  }
}
