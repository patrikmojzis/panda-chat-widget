import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const up: Migration['up'] = async (db) => {
  await sql`
    create table public_write_rate_limit_buckets (
      bucket_key text primary key,
      route text not null,
      window_started_at timestamptz not null,
      request_count integer not null,
      expires_at timestamptz not null,
      constraint public_write_rate_limit_count_positive check (request_count > 0)
    )
  `.execute(db);

  await sql`
    create index public_write_rate_limit_buckets_expires_at_idx
      on public_write_rate_limit_buckets(expires_at)
  `.execute(db);
};

export const down: Migration['down'] = async (db) => {
  await sql`drop table if exists public_write_rate_limit_buckets`.execute(db);
};
