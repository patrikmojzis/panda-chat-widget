import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table widgets
      add column auth_policy text not null default 'allow-anonymous',
      add constraint widgets_auth_policy_check
        check (auth_policy in ('allow-anonymous', 'require-authenticated'))
  `.execute(db);

  await sql`
    create table widget_identity_providers (
      widget_id uuid primary key references widgets(id) on delete cascade,
      issuer text not null,
      active_secret_encrypted text not null,
      previous_secret_encrypted text,
      previous_secret_valid_until timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint widget_identity_providers_previous_secret_check check (
        (previous_secret_encrypted is null and previous_secret_valid_until is null) or
        (previous_secret_encrypted is not null and previous_secret_valid_until is not null)
      )
    )
  `.execute(db);

  await sql`
    create table authenticated_visitors (
      id uuid primary key default gen_random_uuid(),
      widget_id uuid not null references widgets(id) on delete cascade,
      issuer text not null,
      subject text not null,
      display_name text not null,
      email text not null,
      created_at timestamptz not null default now(),
      last_seen_at timestamptz not null default now(),
      unique (widget_id, issuer, subject)
    )
  `.execute(db);

  await sql`
    alter table visitor_sessions
      add column authenticated_visitor_id uuid references authenticated_visitors(id) on delete cascade
  `.execute(db);

  await sql`
    create unique index visitor_sessions_authenticated_visitor_id_idx
      on visitor_sessions(authenticated_visitor_id)
  `.execute(db);

  await sql`
    create index authenticated_visitors_widget_id_idx
      on authenticated_visitors(widget_id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists visitor_sessions_authenticated_visitor_id_idx`.execute(db);
  await sql`alter table visitor_sessions drop column if exists authenticated_visitor_id`.execute(db);
  await sql`drop table if exists authenticated_visitors`.execute(db);
  await sql`drop table if exists widget_identity_providers`.execute(db);
  await sql`alter table widgets drop constraint if exists widgets_auth_policy_check`.execute(db);
  await sql`alter table widgets drop column if exists auth_policy`.execute(db);
}
