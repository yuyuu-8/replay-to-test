import { record } from '@rrweb/record';
import type { eventWithTime } from '@rrweb/types';
import type { Privacy } from './privacy.ts';

export type ReplayEvent = eventWithTime;

export interface ReplayOptions {
  privacy: Privacy;
  emit: (event: ReplayEvent) => void;
  /** Our own panel. */
  blockSelector: string;
}

// rrweb masks texts and inputs but has no hook for attributes, and its Meta event holds the
// full address. In strict mode only attributes that affect the look of the page are kept.
const LOOKS = new Set(
  (
    'class style type role dir lang rel media width height colspan rowspan cols rows size span ' +
    'viewbox d fill stroke stroke-width stroke-linecap stroke-linejoin transform x y x1 x2 y1 y2 ' +
    'cx cy r rx ry points preserveaspectratio checked disabled selected open hidden value _csstext'
  ).split(' '),
);

type Json = Record<string, unknown>;

function cleanAttributes(attributes: Json, tag?: string): Json {
  return Object.fromEntries(
    Object.entries(attributes).flatMap(([name, value]) => {
      const key = name.toLowerCase();
      if (LOOKS.has(key) || key.startsWith('rr_') || key.startsWith('xmlns')) {
        return [[name, typeof value === 'string' ? value.replace(/url\([^)]*\)/g, 'none') : value]];
      }
      if (key === 'href' && tag === 'link' && attributes.rel === 'stylesheet') {
        return [[name, String(value).split(/[?#]/)[0]]];
      }
      return [];
    }),
  );
}

function cleanNode(node: Json): void {
  if (node.attributes)
    node.attributes = cleanAttributes(node.attributes as Json, node.tagName as string);
  for (const child of (node.childNodes as Json[] | undefined) ?? []) cleanNode(child);
}

function sanitize(event: ReplayEvent, privacy: Privacy): ReplayEvent {
  const copy = structuredClone(event) as unknown as { type: number; data: Json };
  const { type, data } = copy;
  if (type === 4) data.href = privacy.url(data.href as string);
  if (type === 2) cleanNode(data.node as Json);
  if (type === 3 && data.source === 0) {
    for (const added of data.adds as { node: Json }[]) cleanNode(added.node);
    for (const changed of data.attributes as { attributes: Json }[]) {
      changed.attributes = cleanAttributes(changed.attributes);
    }
  }
  return copy as unknown as ReplayEvent;
}

export function recordReplay({ privacy, emit, blockSelector }: ReplayOptions): () => void {
  const strict = privacy.mode === 'strict';
  const stop = record({
    emit: (event) => emit(strict ? sanitize(event, privacy) : event),
    maskInputOptions: { password: true },
    blockSelector: strict
      ? `${blockSelector}, img, picture, canvas, video, audio, iframe, embed, object`
      : blockSelector,
    ...(strict
      ? {
          maskAllInputs: true,
          maskTextSelector: '*',
          maskTextFn: (text: string, element: HTMLElement | null) =>
            element && privacy.mayShow(element, text) ? text : text.replace(/\S/g, '*'),
        }
      : {}),
    sampling: { mousemove: 100, scroll: 150, input: 'last' },
  });
  return () => stop?.();
}
