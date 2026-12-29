import type { Journal, Judgement, Plan, RunResult } from '@rtt/core';
import type { PipelineResult } from '@rtt/pipeline';
import type { Db } from './db.ts';

export type RecordingStatus = 'waiting' | 'queued' | 'running' | 'done' | 'error';

export interface Recording {
  id: string;
  title: string;
  origin: string;
  journal: Journal;
  durationMs: number;
  status: RecordingStatus;
  stage: string | null;
  error: string | null;
  plan: Plan | null;
  judgement: Judgement | null;
  confirmed: boolean;
  shortening: string | null;
  advisorError: string | null;
  /** Steps the language model finds needless and runs cannot judge. */
  doubted: string[] | null;
  fixedUrl: string | null;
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
  createdAt: string;
}

export interface Site {
  origin: string;
  allowed: boolean;
  extraOrigins: string[];
}

const camel = <T>(row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase()),
      value,
    ]),
  ) as T;

export class Recordings {
  constructor(private readonly db: Db) {}

  private async many<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.db.query(sql, params)).rows.map((row) => camel<T>(row));
  }

  private async one<T>(sql: string, params: unknown[]): Promise<T | null> {
    return (await this.many<T>(sql, params))[0] ?? null;
  }

  async create(journal: Journal, origin: string): Promise<string> {
    await this.db.query('insert into sites (origin) values ($1) on conflict do nothing', [origin]);
    const row = await this.one<{ id: string }>(
      `insert into recordings (title, origin, journal, duration_ms, status)
       values ($1, $2, $3, $4, 'waiting') returning id`,
      [journal.title, origin, JSON.stringify(journal), Math.round(journal.assertedAt)],
    );
    return row!.id;
  }

  list() {
    return this.many<Omit<Recording, 'journal' | 'plan'>>(
      `select id, title, origin, duration_ms, status, stage, judgement, confirmed, created_at
       from recordings order by created_at desc limit 200`,
    );
  }

  get = (id: string) => this.one<Recording>('select * from recordings where id = $1', [id]);

  async delete(id: string) {
    await this.db.query('delete from recordings where id = $1', [id]);
  }

  async setStatus(
    id: string,
    status: RecordingStatus,
    stage: string | null = null,
    error?: string,
  ) {
    await this.db.query('update recordings set status = $2, stage = $3, error = $4 where id = $1', [
      id,
      status,
      stage,
      error ?? null,
    ]);
  }

  async setFixedUrl(id: string, url: string | null) {
    await this.db.query('update recordings set fixed_url = $2 where id = $1', [id, url]);
  }

  async saveResult(id: string, result: PipelineResult) {
    await this.db.query(
      `update recordings set status = 'done', stage = null, error = null, plan = $2,
         judgement = $3, confirmed = $4, shortening = $5, advisor_error = $6,
         doubted = $7 where id = $1`,
      [
        id,
        JSON.stringify(result.plan),
        JSON.stringify(result.judgement),
        result.confirmed,
        result.shortening,
        result.advisorError ?? null,
        JSON.stringify(result.doubted ?? []),
      ],
    );
  }

  async setConfirmed(id: string) {
    await this.db.query('update recordings set confirmed = true where id = $1', [id]);
  }

  runs = (recordingId: string) =>
    this.many<Run>(
      `select id, stage, fixed_version, plan, judgement, result, has_files, duration_ms, created_at
       from runs where recording_id = $1 order by created_at`,
      [recordingId],
    );

  async clearRuns(recordingId: string) {
    await this.db.query('delete from runs where recording_id = $1', [recordingId]);
  }

  async addRun(id: string, recordingId: string, run: Omit<Run, 'id' | 'createdAt'>) {
    await this.db.query(
      `insert into runs
         (id, recording_id, stage, fixed_version, plan, judgement, result, has_files, duration_ms)
       select $1, id, $3, $4, $5, $6, $7, $8, $9 from recordings where id = $2`,
      [
        id,
        recordingId,
        run.stage,
        run.fixedVersion,
        JSON.stringify(run.plan),
        JSON.stringify(run.judgement),
        JSON.stringify(run.result),
        run.hasFiles,
        run.durationMs,
      ],
    );
  }

  runOwner = (runId: string) =>
    this.one<{ recordingId: string }>('select recording_id from runs where id = $1', [runId]);

  comments = (recordingId: string) =>
    this.many<Comment>(
      'select id, at_ms, body, created_at from comments where recording_id = $1 order by at_ms',
      [recordingId],
    );

  async addComment(recordingId: string, atMs: number, body: string) {
    await this.db.query('insert into comments (recording_id, at_ms, body) values ($1, $2, $3)', [
      recordingId,
      atMs,
      body,
    ]);
  }

  async deleteComment(recordingId: string, id: string) {
    await this.db.query('delete from comments where recording_id = $1 and id = $2', [
      recordingId,
      id,
    ]);
  }

  site = (origin: string) => this.one<Site>('select * from sites where origin = $1', [origin]);

  async saveSite({ origin, allowed, extraOrigins }: Site) {
    await this.db.query(
      `insert into sites (origin, allowed, extra_origins) values ($1, $2, $3)
       on conflict (origin) do update set allowed = $2, extra_origins = $3`,
      [origin, allowed, extraOrigins],
    );
  }

  waitingFor = (origin: string) =>
    this.many<{ id: string }>(
      `select id from recordings where origin = $1 and status = 'waiting'`,
      [origin],
    );
}
