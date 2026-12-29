import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
  /** The embedded database, when no Postgres server is configured. */
  embedded?: PGlite;
}

const SCHEMA = `
create table if not exists recordings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  origin text not null,
  journal jsonb not null,
  duration_ms integer not null,
  status text not null check (status in ('waiting', 'queued', 'running', 'done', 'error')),
  stage text,
  error text,
  plan jsonb,
  judgement jsonb,
  confirmed boolean not null default false,
  shortening text,
  advisor_error text,
  fixed_url text,
  created_at timestamptz not null default now()
);
alter table recordings add column if not exists doubted jsonb;
-- Runs repeat every recorded action dozens of times, so each site needs a permission first.
create table if not exists sites (
  origin text primary key,
  allowed boolean not null default false,
  extra_origins text[] not null default '{}'
);
create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references recordings on delete cascade,
  stage text not null,
  fixed_version boolean not null,
  plan jsonb not null,
  judgement jsonb not null,
  result jsonb not null,
  has_files boolean not null,
  duration_ms integer not null,
  created_at timestamptz not null default now()
);
create index if not exists runs_recording on runs (recording_id, created_at);
create table if not exists comments (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references recordings on delete cascade,
  at_ms integer not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists comments_recording on comments (recording_id, at_ms);
`;

export async function openDb(url: string | undefined, directory?: string): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    await pool.query(SCHEMA);
    return {
      query: async <T>(sql: string, params?: unknown[]) => ({
        rows: (await pool.query(sql, params)).rows as T[],
      }),
      close: () => pool.end(),
    };
  }
  const embedded = await PGlite.create(directory ?? 'memory://');
  await embedded.exec(SCHEMA);
  return {
    query: async <T>(sql: string, params?: unknown[]) => ({
      rows: (await embedded.query<T>(sql, params)).rows,
    }),
    close: () => embedded.close(),
    embedded,
  };
}
