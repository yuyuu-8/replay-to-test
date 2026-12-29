import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { buildPlan, type Plan } from '@rtt/core';
import type { BugId } from '@rtt/demo/bugs';
import { SCENARIOS } from '@rtt/demo/scenarios';
import { chatAdvisor, processRecording } from '@rtt/pipeline';
import { record, run, withoutBug } from './record.ts';

// Runs mostly wait for timeouts, so there is a worker per bug. `RTT_BENCH=full` also measures
// with a fixed version at hand and takes several times longer.
const { RTT_BENCH } = process.env;
test.skip(!RTT_BENCH, 'Set RTT_BENCH to measure the whole pipeline');

const ROWS = fileURLToPath(new URL('../.data/bench', import.meta.url));
const REPORT = fileURLToPath(new URL('../../../docs/bench.md', import.meta.url));
const { LLM_BASE_URL, LLM_MODEL, LLM_API_KEY } = process.env;
const advisor =
  LLM_BASE_URL && LLM_MODEL
    ? chatAdvisor({
        baseUrl: LLM_BASE_URL,
        model: LLM_MODEL,
        ...(LLM_API_KEY ? { apiKey: LLM_API_KEY } : {}),
      })
    : undefined;

interface Row {
  bug: string;
  fixedKnown: boolean;
  before: number;
  after: number;
  shortening: string;
  runs: number;
  sound: boolean;
}

/** Seven actions that have nothing to do with any of the bugs. */
async function detour(page: Page) {
  await page.getByRole('button', { name: 'New deal' }).click();
  await page.getByLabel('Merchant').fill('Never mind');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('checkbox', { name: 'Select Sunrise Laundry' }).check();
  await page.getByRole('checkbox', { name: 'Select Sunrise Laundry' }).uncheck();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByRole('table')).toHaveAttribute('aria-busy', 'false');
}

for (const fixedKnown of RTT_BENCH === 'full' ? [false, true] : [false]) {
  for (const bug of Object.keys(SCENARIOS) as BugId[]) {
    test(`${bug}, ${fixedKnown ? 'with a fixed version' : 'on its own'}`, async ({ page }) => {
      test.setTimeout(180_000);
      const journal = await record(page, bug, detour);
      await page.close();
      let runs = 0;
      const count = (plan: Plan, stage: string) => {
        runs += 1;
        return run(plan, { quick: stage === 'shorten' });
      };
      const result = await processRecording({
        journal,
        run: count,
        watch: async (plan) => (await run(plan, { watch: true, quick: true })).seen,
        ...(fixedKnown ? { runFixed: (plan, stage) => count(withoutBug(plan), stage) } : {}),
        ...(advisor ? { advisor } : {}),
        parallel: 2,
      });
      expect(result.judgement).toMatchObject({ verdict: 'reproduced' });

      const before = buildPlan(journal).steps.length;
      const after = result.plan.steps.length;
      // The point of the whole thing: the short test still has to turn green after a fix.
      const sound = (await run(withoutBug(result.plan))).verdict === 'not-reproduced';
      const { shortening } = result;
      const row: Row = { bug, fixedKnown, before, after, shortening, runs, sound };
      await mkdir(ROWS, { recursive: true });
      await writeFile(join(ROWS, `${bug}-${fixedKnown}.json`), JSON.stringify(row));
      expect(sound, JSON.stringify(result.plan.steps.map((step) => step.title))).toBe(true);
    });
  }
}

test.afterAll(async () => {
  // Every worker gets here; the last one sees all the rows. Rows of earlier benchmarks stay, so
  // that the quick one updates its half of the report.
  const names = await readdir(ROWS).catch(() => []);
  if (names.length < 20) return;
  const rows = await Promise.all(
    names.map(async (name) => JSON.parse(await readFile(join(ROWS, name), 'utf8')) as Row),
  );
  const table = (known: boolean) => [
    '| Баг | Шагов в записи | Шагов в тесте | Прогонов | Итог | Зелёный без бага |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows
      .filter((row) => row.fixedKnown === known)
      .sort((a, b) => a.bug.localeCompare(b.bug))
      .map((row) =>
        [row.bug, row.before, row.after, row.runs, row.shortening, row.sound ? 'да' : 'НЕТ']
          .join(' | ')
          .replace(/^|$/g, (_, at: number) => (at === 0 ? '| ' : ' |')),
      ),
  ];
  const text = [
    '# Замер конвейера',
    '',
    'Файл пишет `pnpm bench` (`RTT_BENCH=full` для обеих таблиц). Перед каждым сценарием стенда добавлены семь лишних действий.',
    `Языковая модель: ${advisor ? LLM_MODEL : 'не использовалась'}.`,
    '',
    '## Исправленной версии нет',
    '',
    ...table(false),
    '',
    '## Исправленная версия известна',
    '',
    ...table(true),
    '',
  ];
  await writeFile(REPORT, text.join('\n'));
});
