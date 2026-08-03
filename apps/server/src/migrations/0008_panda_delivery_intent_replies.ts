import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`alter table panda_delivery_intents add column replied_at timestamptz`.execute(db);
  await sql`alter table panda_delivery_intents drop constraint panda_delivery_intents_status_check`.execute(db);
  await sql`
    alter table panda_delivery_intents
      add constraint panda_delivery_intents_status_check check (status in ('queued', 'claimed', 'replied'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`update panda_delivery_intents set status = 'claimed' where status = 'replied'`.execute(db);
  await sql`alter table panda_delivery_intents drop constraint panda_delivery_intents_status_check`.execute(db);
  await sql`
    alter table panda_delivery_intents
      add constraint panda_delivery_intents_status_check check (status in ('queued', 'claimed'))
  `.execute(db);
  await sql`alter table panda_delivery_intents drop column replied_at`.execute(db);
}
