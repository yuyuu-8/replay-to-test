import { describeTarget, observedValue, picked, type Judgement, type Plan } from '@rtt/core';
import type { RecordingItem } from './api.ts';

export type Tone = 'good' | 'bad' | 'warn' | 'idle';

const STAGES: Record<string, string> = {
  check: 'First run',
  timing: 'Repeating the recorded timing',
  repair: 'Trying another locator',
  repeat: 'Checking that it is stable',
  shorten: 'Removing extra steps',
  confirm: 'Checking the fixed version',
};

export const stageName = (stage: string) => STAGES[stage] ?? stage;

export function verdictName({ verdict, reason }: Judgement): string {
  switch (verdict) {
    case 'reproduced':
      return 'Bug reproduced';
    case 'not-reproduced':
      return 'Bug not reproduced';
    case 'flaky':
      return 'Comes and goes';
    case 'infrastructure-error':
      return 'Did not run';
    case 'broken':
      return reason === 'different-value' ? 'Another problem' : 'Test is broken';
  }
}

export function summary(item: RecordingItem): { text: string; tone: Tone } {
  if (item.status === 'waiting') return { text: 'Needs permission', tone: 'warn' };
  if (item.status === 'queued') return { text: 'In the queue', tone: 'idle' };
  if (item.status === 'running') return { text: stageName(item.stage ?? 'check'), tone: 'idle' };
  if (item.status === 'error' || !item.judgement) return { text: 'Did not run', tone: 'warn' };
  if (item.confirmed) return { text: 'Confirmed by a fix', tone: 'good' };
  const tone = item.judgement.verdict === 'reproduced' ? 'bad' : 'warn';
  return { text: verdictName(item.judgement), tone };
}

const EXPLANATIONS: Record<string, string> = {
  'same-value':
    'All steps passed and the final check saw the same wrong value as in the recording.',
  passed:
    'All steps passed and the final check found what was expected. The bug may depend on data or timing the test does not have.',
  'step-failed': 'A step before the final check failed, so the run says nothing about the bug.',
  'element-missing': 'The element from the final check was not found.',
  'different-value':
    'The final check failed with another value than in the recording. That is a different problem.',
  'no-site': 'The site could not be opened.',
  'runs-disagree': 'The same test gave different results.',
};

export const explain = ({ reason }: Judgement) => EXPLANATIONS[reason] ?? '';

export const SHORTENING: Record<string, string> = {
  shortened: 'Extra steps were removed. The bug still shows without them.',
  'already-minimal': 'Every step is needed: without any of them the bug does not show.',
  'cannot-tell':
    'All steps were kept. The wrong value was on the page before these actions, so runs alone cannot tell which of them had to change it. Give the address of a fixed version to shorten the test.',
};

export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function problem({ assertion }: Plan): string {
  const element = describeTarget(picked(assertion.target));
  switch (assertion.check) {
    case 'hidden':
      return `${element} should not be here`;
    case 'enabled':
      return `${element} should be ${assertion.expected ? 'enabled' : 'disabled'}`;
    case 'checked':
      return `${element} should be ${assertion.expected ? 'checked' : 'unchecked'}`;
    default:
      return `Should be “${assertion.expected}”, but it is “${observedValue(assertion)}”`;
  }
}
