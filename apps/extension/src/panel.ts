import {
  observe,
  toAssertion,
  type Expectation,
  type Observation,
  type Privacy,
} from '@rtt/recorder';
import type { Finish } from './messages.ts';
import css from './panel.css?inline';

export const HOST_TAG = 'replay-to-test';

let host: HTMLElement | null = null;

export const isOurs = (event: Event) => host !== null && event.composedPath().includes(host);

export interface PanelOptions {
  privacy: Privacy;
  startedAt: number;
  onMark: () => void;
  onFinish: (finish: Finish) => Promise<void>;
  onCancel: () => Promise<void>;
}

/**
 * Moves the panel above everything else. Windows and menus of some libraries (Angular CDK among
 * them) live in the browser's top layer, where no z-index reaches; whoever came last is on top.
 */
function raise() {
  if (!host?.isConnected) return;
  if (host.matches(':popover-open')) host.hidePopover();
  host.showPopover();
}

const LEAVING = ['mouseout', 'mouseleave', 'pointerout', 'pointerleave'];
const hold = (event: Event) => event.stopImmediatePropagation();

/** Keeps menus and tooltips open: the page does not get to know that the mouse has left. */
function freeze() {
  for (const type of LEAVING) window.addEventListener(type, hold, { capture: true });
  return () => {
    for (const type of LEAVING) window.removeEventListener(type, hold, { capture: true });
  };
}

type Child = Node | string;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

interface Choice {
  label: string;
  input?: HTMLInputElement;
  read: () => Expectation;
}

function choicesFor(seen: Observation): Choice[] {
  const choices: Choice[] = [];
  const field = (check: 'text' | 'value', label: string, value: string) => {
    const input = el('input', { type: 'text', value });
    choices.push({ label, input, read: () => ({ check, expected: input.value }) });
  };
  if (seen.value !== undefined) field('value', 'The value should be', seen.value);
  else if (seen.text !== '' && seen.text.length <= 300)
    field('text', 'The text should be', seen.text);
  choices.push({ label: 'It should not be here', read: () => ({ check: 'hidden' }) });
  if (seen.enabled !== undefined) {
    const label = `It should be ${seen.enabled ? 'disabled' : 'enabled'}`;
    choices.push({ label, read: () => ({ check: 'enabled' }) });
  }
  if (seen.checked !== undefined) {
    const label = `It should be ${seen.checked ? 'unchecked' : 'checked'}`;
    choices.push({ label, read: () => ({ check: 'checked' }) });
  }
  if (seen.count !== undefined) {
    const input = el('input', { type: 'number', min: '0', value: String(seen.count) });
    choices.push({
      label: `The number of these should be (now ${seen.count})`,
      input,
      read: () => ({ check: 'count', expected: Number(input.value) }),
    });
  }
  return choices;
}

/** The recording bar, the element picker and the "what is wrong" form, all inside the page. */
export function mountPanel({ privacy, startedAt, onMark, onFinish, onCancel }: PanelOptions): void {
  host = document.createElement(HOST_TAG);
  host.popover = 'manual';
  const root = host.attachShadow({ mode: 'open' });
  const style = el('style', { textContent: css });

  // The page must not react to what happens in the panel, for example with its own hotkeys.
  for (const type of ['keydown', 'keyup', 'keypress', 'input', 'change', 'click', 'mousedown']) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }

  const show = (...nodes: Node[]) => root.replaceChildren(style, ...nodes);

  let unfreeze: (() => void) | null = null;

  // Pressing the button means taking the mouse off the menu or the tooltip that is wrong.
  const onKey = (event: KeyboardEvent) => {
    if (event.code !== 'KeyM' || !event.altKey || !event.shiftKey || unfreeze) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pick();
  };
  // Does not bubble, but can be seen on its way down.
  const onToggle = (event: Event) => {
    if (event.target !== host && (event as ToggleEvent).newState === 'open') raise();
  };
  window.addEventListener('keydown', onKey, { capture: true });
  document.addEventListener('toggle', onToggle, { capture: true });

  const close = () => {
    unfreeze?.();
    window.removeEventListener('keydown', onKey, { capture: true });
    document.removeEventListener('toggle', onToggle, { capture: true });
    clearInterval(timer);
    host?.remove();
  };

  const time = el('span', { className: 'time' });
  const tick = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  tick();
  const timer = setInterval(tick, 1_000);

  const cancel = () => {
    close();
    void onCancel();
  };

  function showBar() {
    const mark = el('button', { className: 'main', onclick: pick }, 'Show the problem');
    const bar = el(
      'div',
      { className: 'bar' },
      el('span', { className: 'dot' }),
      time,
      mark,
      el('span', { className: 'keys' }, 'or Alt+Shift+M'),
      el('button', { onclick: cancel }, 'Cancel'),
    );
    // Keep the focus where it is: losing it closes menus and changes the page.
    bar.addEventListener('pointerdown', (event) => event.preventDefault());
    bar.addEventListener('mousedown', (event) => event.preventDefault());
    show(bar);
  }

  function pick() {
    onMark();
    unfreeze ??= freeze();
    const box = el('div', { className: 'box', hidden: true });
    // A sheet over the page: disabled buttons get no mouse events of their own.
    const shade = el('div', { className: 'shade' });
    const under = (event: MouseEvent) =>
      document
        .elementsFromPoint(event.clientX, event.clientY)
        .find((element) => element !== host && element !== document.documentElement);
    shade.addEventListener('mousemove', (event) => {
      const rect = under(event)?.getBoundingClientRect();
      box.hidden = !rect;
      if (!rect) return;
      Object.assign(box.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
    });
    shade.addEventListener('mousedown', (event) => event.preventDefault());
    shade.addEventListener('click', (event) => {
      const element = under(event);
      if (element) showForm(element, box);
    });
    const hint = el('div', { className: 'bar' }, 'Click the element that is wrong');
    hint.append(el('button', { onclick: cancel }, 'Cancel'));
    show(shade, box, hint);
  }

  function showForm(element: Element, box: HTMLElement) {
    const pickedAt = Date.now();
    const seen = observe(element, privacy);
    const choices = choicesFor(seen);
    const radios = choices.map((_, index) =>
      el('input', { type: 'radio', name: 'check', checked: index === 0, id: `c${index}` }),
    );
    const options = choices.map(({ label, input }, index) => {
      const radio = radios[index]!;
      input?.setAttribute('aria-label', label);
      input?.addEventListener('focus', () => (radio.checked = true));
      const text = el('label', { htmlFor: radio.id }, label);
      return el('div', { className: 'option' }, radio, text, ...(input ? [input] : []));
    });

    const byText = seen.candidates.flatMap(({ within }) =>
      within && 'role' in within && within.hasText ? [within.hasText] : [],
    )[0];
    const byNumber = seen.candidates.flatMap(({ within }) =>
      within && 'nth' in within && within.nth !== undefined ? [within.nth] : [],
    )[0];
    const row = el('select', {}, el('option', { value: 'content' }, `The row with “${byText}”`));
    row.append(el('option', { value: 'position' }, `Row number ${byNumber}, whatever it shows`));
    const sorted = element
      .closest('table, [role="table"], [role="grid"]')
      ?.querySelector('[aria-sort="ascending"], [aria-sort="descending"]');
    row.value = sorted ? 'position' : 'content';
    const rowField = el('label', { className: 'field' }, 'Which row is this?', row);

    const title = el('input', { type: 'text', required: true, maxLength: 300 });
    title.placeholder = 'The amount is not updated after saving';

    const form = el(
      'form',
      { className: 'form' },
      el('h2', {}, 'What is wrong here?'),
      el('div', { className: 'seen' }, `Now: ${short(seen.value ?? seen.text) || 'empty'}`),
      ...options,
      ...(byText && byNumber !== undefined ? [rowField] : []),
      el('label', { className: 'field' }, 'Name of the bug', title),
      el(
        'div',
        { className: 'actions' },
        el('button', { type: 'button', onclick: pick }, 'Pick another'),
        el('button', { className: 'main' }, 'Continue'),
      ),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const index = Math.max(
        0,
        radios.findIndex((radio) => radio.checked),
      );
      const position = byNumber !== undefined && row.value === 'position';
      const assertion = toAssertion(
        seen,
        choices[index]!.read(),
        position ? 'position' : 'content',
        privacy,
      );
      close();
      void onFinish({
        title: title.value.trim() || 'Untitled bug',
        assertion,
        pickedAt,
        viewport: { width: innerWidth, height: innerHeight },
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    });
    show(box, form);
  }

  showBar();
  const attach = () => {
    document.documentElement.append(host!);
    raise();
  };
  if (document.documentElement) attach();
  else document.addEventListener('DOMContentLoaded', attach);
}
