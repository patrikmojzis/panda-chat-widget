import { sql } from 'kysely';
import type { Migration } from 'kysely/migration';

export const up: Migration['up'] = async (db) => {
  await sql`alter table panda_delivery_intents add column claim_id uuid`.execute(db);
  await sql`alter table panda_delivery_intents add column lease_expires_at timestamptz`.execute(db);
  await sql`alter table panda_delivery_intents add column attempt_count integer not null default 0`.execute(db);
  await sql`alter table panda_delivery_intents add column next_attempt_at timestamptz not null default now()`.execute(db);
  await sql`alter table panda_delivery_intents add column gateway_event_id text`.execute(db);
  await sql`alter table panda_delivery_intents add column sent_at timestamptz`.execute(db);
  await sql`alter table panda_delivery_intents add column failed_at timestamptz`.execute(db);
  await sql`alter table panda_delivery_intents add column last_error_code text`.execute(db);
  await sql`alter table panda_delivery_intents add column last_http_status integer`.execute(db);
  await sql`alter table panda_delivery_intents drop constraint panda_delivery_intents_status_check`.execute(db);
  await sql`
    update panda_delivery_intents
      set status = 'failed', failed_at = now(), last_error_code = 'legacy_intent_not_deliverable'
      where status <> 'replied'
  `.execute(db);
  await sql`
    alter table panda_delivery_intents
      add constraint panda_delivery_intents_status_check
      check (status in ('queued', 'claimed', 'sent', 'replied', 'failed'))
  `.execute(db);
  await sql`alter table panda_delivery_intents drop column route_handle_snapshot`.execute(db);
  await sql`alter table widgets drop column panda_route_handle`.execute(db);
  await sql`drop index if exists panda_delivery_intents_status_created_at_idx`.execute(db);
  await sql`
    create index panda_delivery_intents_dispatch_idx
      on panda_delivery_intents(status, next_attempt_at, lease_expires_at, created_at)
  `.execute(db);
};

export const down: Migration['down'] = async (db) => {
  await sql`drop index if exists panda_delivery_intents_dispatch_idx`.execute(db);
  await sql`alter table widgets add column panda_route_handle text`.execute(db);
  await sql`alter table panda_delivery_intents add column route_handle_snapshot text not null default 'legacy'`.execute(db);
  await sql`alter table panda_delivery_intents drop constraint panda_delivery_intents_status_check`.execute(db);
  await sql`update panda_delivery_intents set status = 'claimed' where status in ('sent', 'failed')`.execute(db);
  await sql`
    alter table panda_delivery_intents
      add constraint panda_delivery_intents_status_check check (status in ('queued', 'claimed', 'replied'))
  `.execute(db);
  await sql`create index panda_delivery_intents_status_created_at_idx on panda_delivery_intents(status, created_at)`.execute(db);
  await sql`alter table panda_delivery_intents drop column last_http_status`.execute(db);
  await sql`alter table panda_delivery_intents drop column last_error_code`.execute(db);
  await sql`alter table panda_delivery_intents drop column failed_at`.execute(db);
  await sql`alter table panda_delivery_intents drop column sent_at`.execute(db);
  await sql`alter table panda_delivery_intents drop column gateway_event_id`.execute(db);
  await sql`alter table panda_delivery_intents drop column next_attempt_at`.execute(db);
  await sql`alter table panda_delivery_intents drop column attempt_count`.execute(db);
  await sql`alter table panda_delivery_intents drop column lease_expires_at`.execute(db);
  await sql`alter table panda_delivery_intents drop column claim_id`.execute(db);
};
