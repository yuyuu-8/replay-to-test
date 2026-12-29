import { assertionTitle, buildPlan, type JournalStep } from '@rtt/core';
import { upload } from '../../src/server.ts';
import { store } from '../../src/store.ts';

const main = document.getElementById('main')!;
const id = new URLSearchParams(location.search).get('id') ?? '';

function add<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  text = '',
  props: Partial<HTMLElementTagNameMap[K]> = {},
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.textContent = text;
  parent.append(node);
  return node;
}

const typed = (step: JournalStep | undefined) => {
  if (step?.kind !== 'fill') return '';
  return 'text' in step.value ? step.value.text || '(empty)' : `hidden, shape ${step.value.shape}`;
};

const recording = await store.get(id);
if (!recording?.journal) {
  add(main, 'p', 'This recording was sent or deleted.');
} else {
  const { journal, privacy } = recording;
  add(main, 'h1', journal.title);
  add(
    main,
    'p',
    privacy === 'strict'
      ? 'Typed text and page data stayed in the browser. Check that the list below has nothing private.'
      : 'This recording holds everything that was on the page. Send it only if the data is made up.',
    { className: 'hint' },
  );

  let problem = '';
  const list = add(main, 'ol');
  try {
    const plan = buildPlan(journal);
    for (const step of plan.steps) {
      const item = add(list, 'li', step.title);
      const value = typed(journal.steps.find((source) => source.id === step.id));
      if (value) {
        item.append(' ');
        add(item, 'code', value);
      }
    }
    add(list, 'li', assertionTitle(plan.assertion));
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }

  const status = add(main, 'p', problem, { className: 'error', role: 'alert' });
  const actions = add(main, 'div', '', { className: 'actions' });
  const file = async () => ({ journal, events: await store.events(id) });

  const send = add(actions, 'button', 'Send', { className: 'main' });
  send.onclick = async () => {
    send.disabled = true;
    status.textContent = '';
    try {
      const address = await upload(await file());
      await store.delete(id);
      location.href = address;
    } catch (error) {
      status.textContent = `${error instanceof Error ? error.message : error}. The recording is still here.`;
      send.disabled = false;
    }
  };

  add(actions, 'button', 'Save as a file').onclick = async () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(await file())]));
    Object.assign(document.createElement('a'), { href: url, download: 'recording.json' }).click();
    URL.revokeObjectURL(url);
  };

  add(actions, 'button', 'Delete').onclick = async () => {
    await store.delete(id);
    location.reload();
  };
}
