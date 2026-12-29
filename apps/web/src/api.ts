import type { Journal, Judgement, Plan, RunResult } from '@rtt/core';
import type { eventWithTime } from '@rrweb/types';

export type Status = 'waiting' | 'queued' | 'running' | 'done' | 'error';

export interface RecordingItem {
  id: string;
  title: string;
  origin: string;
  durationMs: number;
  status: Status;
  stage: string | null;
  judgement: Judgement | null;
  confirmed: boolean;
  createdAt: string;
}

export interface Run {
  id: string;
  stage: string;
  fixedVersion: boolean;
  plan: Plan;
  judgement: Judgement;
  result: RunResult;
  hasFiles: boolean;
  durationMs: number;
  createdAt: string;
}

export interface Comment {
  id: string;
  atMs: number;
  body: string;
}

export interface RecordingDetails extends RecordingItem {
  journal: Journal;
  plan: Plan;
  code: string;
  error: string | null;
  shortening: string | null;
  advisorError: string | null;
  /** Absent in recordings made before this was kept. */
  doubted?: string[] | null;
  fixedUrl: string | null;
  runs: Run[];
  comments: Comment[];
  site: { origin: string; allowed: boolean; extraOrigins: string[] } | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  });
  if (!response.ok) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, error ?? `Error ${response.status}`);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** A static site with a few saved recordings and nothing to run them on. */
export const DEMO = import.meta.env.VITE_DEMO === '1';
const BASE = import.meta.env.BASE_URL;

async function saved<T>(file: string): Promise<T> {
  const response = await fetch(`${BASE}demo/${file}`);
  if (!response.ok) throw new ApiError(response.status, 'There is no such recording in the demo');
  return (await response.json()) as T;
}

const readOnly = {
  list: () => saved<RecordingItem[]>('list.json'),
  get: (id: string) => saved<RecordingDetails>(`${id}.json`),
  events: (id: string) => saved<eventWithTime[]>(`${id}.events.json`),
};

const server = {
  list: () => call<RecordingItem[]>('GET', '/recordings'),
  get: (id: string) => call<RecordingDetails>('GET', `/recordings/${id}`),
  events: (id: string) => call<eventWithTime[]>('GET', `/recordings/${id}/events`),
  process: (id: string, fixedUrl: string | null) =>
    call('POST', `/recordings/${id}/process`, { fixedUrl }),
  verify: (id: string, fixedUrl: string | null) =>
    call('POST', `/recordings/${id}/verify`, { fixedUrl }),
  delete: (id: string) => call('DELETE', `/recordings/${id}`),
  comment: (id: string, atMs: number, body: string) =>
    call('POST', `/recordings/${id}/comments`, { atMs, body }),
  deleteComment: (id: string, comment: string) =>
    call('DELETE', `/recordings/${id}/comments/${comment}`),
  allowSite: (origin: string, extraOrigins: string[]) =>
    call('PUT', '/sites', { origin, allowed: true, extraOrigins }),
};

export const api = DEMO ? { ...server, ...readOnly } : server;

/** The demo lives on a file server, which knows no addresses but those of files. */
export const linkTo = (id?: string) =>
  DEMO ? `${BASE}${id ? `?recording=${id}` : ''}` : id ? `/recordings/${id}` : '/';

export function currentRecording(): string | null {
  if (DEMO) return new URLSearchParams(location.search).get('recording');
  const [, section, id] = location.pathname.split('/');
  return section === 'recordings' && id ? id : null;
}
