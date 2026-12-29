import { expect as baseExpect, test as baseTest } from '@playwright/test';

const PROBLEMS: Record<string, string> = {
  unreachable:
    'does not answer. If it runs on this machine, make it listen on 127.0.0.1 or 0.0.0.0, not only on ::1',
  blocked: 'is not in the list of allowed addresses',
};

/** For Playwright any answer means that the page has opened, even "502" from our own proxy. */
export const test = baseTest.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (...args) => {
      const response = await goto(...args);
      const problem = PROBLEMS[response?.headers()['x-rtt-proxy'] ?? ''];
      if (problem) throw new Error(`${new URL(response!.url()).origin} ${problem}`);
      return response;
    };
    await use(page);
  },
});

/** Under this name the reporter looks for the value a failed check saw. */
export const ACTUAL = 'rtt.actual';

interface MatcherError {
  matcherResult?: { actual?: unknown };
}

function reporting(matchers: object): object {
  return new Proxy(matchers, {
    get(object, name, receiver) {
      const matcher: unknown = Reflect.get(object, name, receiver);
      if (name === 'not') return reporting(matcher as object);
      if (typeof matcher !== 'function') return matcher;
      return async (...matcherArgs: unknown[]) => {
        try {
          return await matcher.apply(object, matcherArgs);
        } catch (error) {
          const actual = (error as MatcherError).matcherResult?.actual;
          if (['string', 'number', 'boolean'].includes(typeof actual)) {
            test.info().annotations.push({ type: ACTUAL, description: JSON.stringify(actual) });
          }
          throw error;
        }
      };
    },
  });
}

/**
 * `expect` that also writes down the actual value. Playwright keeps it on the error object only:
 * reporters get a formatted message, and telling "wrong text" from "no such element" by
 * parsing messages would break with the next release.
 */
export const expect = new Proxy(baseExpect, {
  apply(target, self, args: Parameters<typeof baseExpect>) {
    return reporting(Reflect.apply(target, self, args) as object);
  },
}) as typeof baseExpect;

export const SEEN = 'rtt.seen';

/** Notes whether the wrong value is on the page now. Never fails: it is a question, not a check. */
export async function watch(check: (options: { timeout: number }) => Promise<void>) {
  const seen = await check({ timeout: 800 }).then(
    () => true,
    () => false,
  );
  test.info().annotations.push({ type: SEEN, description: String(seen) });
}
