import type { Plan, RunResult } from '@rtt/core';

export interface RunJob {
  plan: Plan;
  /** The site under test; may differ from the one the recording was made on. */
  baseUrl: string;
  /** An empty directory for this run. `out` keeps the trace and the screenshots. */
  dir: string;
  timeoutMs?: number;
  /** Report after which steps the wrong value was already on the page. */
  watch?: boolean;
  /** Give up on a missing element sooner. For attempts whose result is checked again later. */
  quick?: boolean;
}

export type Executor = (job: RunJob) => Promise<RunResult>;
