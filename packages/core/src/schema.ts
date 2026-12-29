import { z } from 'zod';

const text = z.string().max(2_000);
const shortText = z.string().min(1).max(300);
const id = z.string().regex(/^[\w-]{1,40}$/);

/** The container the element was found in, picked by a text that identifies it. */
const scope = z.union([
  z.object({
    role: z.enum(['row', 'listitem', 'dialog', 'region', 'group', 'article', 'form']),
    hasText: shortText.optional(),
    name: shortText.optional(),
    /** Zero-based position, used when the position itself matters ("the first row"). */
    nth: z.number().int().min(0).optional(),
  }),
  /** A block that has no role: a field next to its caption, an open list over the page. */
  z.object({ css: shortText, hasText: shortText.optional() }),
]);

const candidateBase = {
  /** How many elements matched when the step was recorded. */
  matches: z.number().int().min(1),
  /** Which of them was the right one. */
  index: z.number().int().min(0),
  within: scope.optional(),
};

export const candidateSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('testId'), value: shortText, ...candidateBase }),
  z.object({
    by: z.literal('role'),
    role: z.string().regex(/^[a-z]+$/),
    name: shortText.optional(),
    ...candidateBase,
  }),
  z.object({ by: z.literal('label'), value: shortText, ...candidateBase }),
  z.object({ by: z.literal('placeholder'), value: shortText, ...candidateBase }),
  z.object({ by: z.literal('text'), value: shortText, ...candidateBase }),
  z.object({ by: z.literal('title'), value: shortText, ...candidateBase }),
  z.object({ by: z.literal('css'), value: shortText, ...candidateBase }),
]);

export const targetSchema = z.object({
  candidates: z.array(candidateSchema).min(1).max(12),
});

/**
 * What was typed. In strict mode the text never leaves the page: the journal keeps an alias
 * (the same text always gets the same one) and a shape such as `999-99-9999`.
 */
export const typedValueSchema = z.union([
  z.object({ text }),
  z.object({ alias: id, shape: z.string().max(300) }),
]);

const stepBase = {
  id,
  /** Milliseconds since the start of the recording. */
  at: z.number().min(0),
  /** A message ("Saved") that showed up after the previous step and was there before this one. */
  appeared: targetSchema.optional(),
};

const scrollTop = z.number().int().min(0).max(10_000_000);

export const journalStepSchema = z.discriminatedUnion('kind', [
  z.object({
    ...stepBase,
    kind: z.literal('navigate'),
    url: z.url({ protocol: /^https?$/ }).max(2_000),
    /** The step that led to the page load; absent when the address was typed by hand. */
    causedBy: id.optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal('click'),
    target: targetSchema,
    /** A day in a calendar: which one it is depends on today's date. */
    calendar: z.boolean().optional(),
  }),
  z.object({ ...stepBase, kind: z.literal('dblclick'), target: targetSchema }),
  z.object({
    ...stepBase,
    kind: z.literal('fill'),
    target: targetSchema,
    value: typedValueSchema,
    /** Average pause between key presses. */
    keyDelay: z.number().min(0).max(5_000).optional(),
    /** The field changed the text on its own, as input masks do. */
    reformatted: z.boolean().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal('press'),
    target: targetSchema,
    key: z.enum(['Enter', 'Escape', 'Tab', 'Space', 'ArrowUp', 'ArrowDown', 'Backspace']),
  }),
  z.object({ ...stepBase, kind: z.literal('check'), target: targetSchema, checked: z.boolean() }),
  z.object({ ...stepBase, kind: z.literal('select'), target: targetSchema, option: shortText }),
  /** Recorded only when something opened because of it: a menu, a tooltip. */
  z.object({ ...stepBase, kind: z.literal('hover'), target: targetSchema }),
  /** Recorded only for lists that keep just the visible items in the page. */
  z.object({ ...stepBase, kind: z.literal('scroll'), target: targetSchema, top: scrollTop }),
]);

export const assertionSchema = z.discriminatedUnion('check', [
  z.object({ check: z.literal('text'), target: targetSchema, expected: text, observed: text }),
  z.object({ check: z.literal('value'), target: targetSchema, expected: text, observed: text }),
  z.object({
    check: z.literal('count'),
    target: targetSchema,
    expected: z.number().int().min(0),
    observed: z.number().int().min(0),
  }),
  z.object({ check: z.literal('hidden'), target: targetSchema }),
  z.object({ check: z.literal('enabled'), target: targetSchema, expected: z.boolean() }),
  z.object({
    check: z.literal('checked'),
    target: targetSchema,
    expected: z.boolean(),
    /** Set for switches that tell their state only by this class. */
    className: z
      .string()
      .regex(/^[\w-]{1,100}$/)
      .optional(),
  }),
]);

const viewport = z.object({
  width: z.number().int().min(200).max(5_000),
  height: z.number().int().min(200).max(5_000),
});

const timezone = z
  .string()
  .regex(/^[\w+/-]{1,60}$/)
  .optional();

export const journalSchema = z.object({
  version: z.literal(1),
  title: shortText,
  viewport,
  /** Wall clock time that all `at` values count from. The replay has only wall clock times. */
  startedAt: z.number().min(0).optional(),
  timezone,
  steps: z.array(journalStepSchema).min(1).max(500),
  assertion: assertionSchema,
  /** When the tester pointed at the wrong element, on the same clock as the steps. */
  assertedAt: z.number().min(0),
});

const planTarget = targetSchema.extend({
  /** The candidate the test uses. The others are kept so that a person or an LLM can switch. */
  pick: z.number().int().min(0),
});

const planStepBase = {
  id,
  title: shortText,
  /** Wait before the step, only in plans that repeat the tester's own timing. */
  pause: z.number().int().min(0).max(5_000).optional(),
  /** Has to be on the page before the step: leaving earlier would cancel what is in progress. */
  waitFor: planTarget.optional(),
};

export const planStepSchema = z.discriminatedUnion('kind', [
  z.object({ ...planStepBase, kind: z.literal('goto'), path: z.string().regex(/^\/(?!\/)/) }),
  z.object({ ...planStepBase, kind: z.literal('click'), target: planTarget }),
  z.object({ ...planStepBase, kind: z.literal('dblclick'), target: planTarget }),
  z.object({
    ...planStepBase,
    kind: z.literal('fill'),
    target: planTarget,
    value: typedValueSchema,
    /** Type key by key with this delay instead of setting the whole text at once. */
    keyDelay: z.number().int().min(0).max(1_000).optional(),
  }),
  z.object({
    ...planStepBase,
    kind: z.literal('press'),
    target: planTarget,
    key: journalStepSchema.options[4].shape.key,
  }),
  z.object({ ...planStepBase, kind: z.literal('check'), target: planTarget, checked: z.boolean() }),
  z.object({ ...planStepBase, kind: z.literal('select'), target: planTarget, option: shortText }),
  z.object({ ...planStepBase, kind: z.literal('hover'), target: planTarget }),
  z.object({ ...planStepBase, kind: z.literal('scroll'), target: planTarget, top: scrollTop }),
]);

export const planAssertionSchema = z.discriminatedUnion('check', [
  assertionSchema.options[0].extend({ target: planTarget }),
  assertionSchema.options[1].extend({ target: planTarget }),
  assertionSchema.options[2].extend({ target: planTarget }),
  assertionSchema.options[3].extend({ target: planTarget }),
  assertionSchema.options[4].extend({ target: planTarget }),
  assertionSchema.options[5].extend({ target: planTarget }),
]);

export const planSchema = z
  .object({
    version: z.literal(1),
    title: shortText,
    origin: z.url({ protocol: /^https?$/ }),
    viewport,
    /** The date the page should believe in, for tests that pick a day in a calendar. */
    clock: z.object({ time: z.number().min(0), timezone }).optional(),
    steps: z.array(planStepSchema).min(1).max(500),
    assertion: planAssertionSchema,
    assertionPause: z.number().int().min(0).max(5_000).optional(),
  })
  .refine((plan) => plan.steps[0]?.kind === 'goto', 'The first step must open a page')
  .refine(
    (plan) => new Set(plan.steps.map((step) => step.id)).size === plan.steps.length,
    'Step ids must be unique',
  )
  .refine(
    (plan) =>
      [plan.assertion, ...plan.steps].every(
        (item) =>
          (!('target' in item) || item.target.pick < item.target.candidates.length) &&
          (!('waitFor' in item) ||
            !item.waitFor ||
            item.waitFor.pick < item.waitFor.candidates.length),
      ),
    'A step points at a locator that does not exist',
  );

export type Candidate = z.infer<typeof candidateSchema>;
export type Target = z.infer<typeof targetSchema>;
export type PlanTarget = z.infer<typeof planTarget>;
export type TypedValue = z.infer<typeof typedValueSchema>;
export type JournalStep = z.infer<typeof journalStepSchema>;
export type Assertion = z.infer<typeof assertionSchema>;
export type Journal = z.infer<typeof journalSchema>;
export type PlanStep = z.infer<typeof planStepSchema>;
export type PlanAssertion = z.infer<typeof planAssertionSchema>;
export type Plan = z.infer<typeof planSchema>;
