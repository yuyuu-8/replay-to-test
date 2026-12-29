import type { Plan, RunResult } from '@rtt/core';
import { z } from 'zod';

/** The container is not trusted, so its report is checked like any other input. */
const reportSchema = z.object({
  outcome: z
    .object({
      steps: z
        .array(
          z.object({
            passed: z.boolean(),
            durationMs: z.number(),
            error: z.string().max(5_000).optional(),
          }),
        )
        .max(501),
      actual: z.union([z.string().max(10_000), z.number(), z.boolean()]).optional(),
      seen: z.array(z.boolean()).max(500).optional(),
      errors: z.array(z.string().max(5_000)).max(50),
      status: z.string(),
    })
    .nullable(),
  errors: z.array(z.string().max(5_000)).max(50),
  status: z.string(),
});

export function readReport(plan: Plan, json: string): RunResult {
  const report = reportSchema.parse(JSON.parse(json));
  const { outcome } = report;
  if (!outcome || outcome.steps.length === 0) {
    const reason = [...report.errors, ...(outcome?.errors ?? [])][0];
    return { infrastructureError: reason || 'The test did not start', steps: [] };
  }
  const steps = outcome.steps.slice(0, plan.steps.length).map((step, index) => ({
    id: plan.steps[index]!.id,
    ...step,
  }));
  const last = outcome.steps[plan.steps.length];
  return {
    steps,
    ...(outcome.seen?.length ? { seen: outcome.seen } : {}),
    ...(last
      ? {
          assertion: {
            ...last,
            ...(outcome.actual === undefined ? {} : { actual: outcome.actual }),
          },
        }
      : {}),
  };
}
