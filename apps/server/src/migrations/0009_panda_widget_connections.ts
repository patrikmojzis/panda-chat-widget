import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const up: Migration['up'] = async (db) => {
  await sql`
    create table panda_widget_connections (
      widget_id uuid primary key references widgets(id) on delete cascade,
      gateway_base_url text not null,
      event_type text not null,
      oauth_client_id text not null,
      oauth_client_secret_encrypted text not null,
      reply_token_hash text not null unique,
      revision integer not null default 1,
      last_test_status text,
      last_tested_at timestamptz,
      last_test_error_code text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint panda_widget_connections_revision_positive_check check (revision > 0),
      constraint panda_widget_connections_test_status_check
        check (last_test_status is null or last_test_status in ('success', 'failed'))
    )
  `.execute(db);
};

export const down: Migration['down'] = async (db) => {
  await sql`drop table if exists panda_widget_connections`.execute(db);
};
