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

export const api = {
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
