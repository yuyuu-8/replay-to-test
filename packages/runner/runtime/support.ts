import { expect as baseExpect, test } from '@playwright/test';

export { test };

/** Under this name the reporter looks for the value a failed check saw. */
export const ACTUAL = 'rtt.actual';

interface MatcherError {
  matcherResult?: { actual?: unknown };
}

/**
 * `expect` that also writes down the actual value. Playwright keeps it on the error object only:
 * reporters get a formatted message, and telling "wrong text" from "no such element" by
 * parsing messages would break with the next release.
 */
export const expect = new Proxy(baseExpect, {
  apply(target, self, args: Parameters<typeof baseExpect>) {
    const matchers = Reflect.apply(target, self, args) as object;
    return new Proxy(matchers, {
      get(object, name, receiver) {
        const matcher: unknown = Reflect.get(object, name, receiver);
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
  },
}) as typeof baseExpect;
