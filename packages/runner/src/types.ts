import type { Plan, RunResult } from '@rtt/core';

export interface RunJob {
  plan: Plan;
  /** The site under test; may differ from the one the recording was made on. */
  baseUrl: string;
  /** An empty directory for this run. `out` keeps the trace and the screenshots. */
  dir: string;
  timeoutMs?: number;
}

export type Executor = (job: RunJob) => Promise<RunResult>;
