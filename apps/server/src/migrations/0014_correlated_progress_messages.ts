import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table messages
      add column message_kind text not null default 'message',
      add column reply_to_message_id uuid references messages(id),
      add constraint messages_kind_check check (message_kind in ('message', 'progress')),
      add constraint messages_progress_correlation_check check (
        message_kind <> 'progress' or (sender = 'agent' and reply_to_message_id is not null)
      ),
      add constraint messages_reply_not_self_check check (
        reply_to_message_id is null or reply_to_message_id <> id
      )
  `.execute(db);

  await sql`
    update messages as message
      set reply_to_message_id = intent.visitor_message_id
      from panda_delivery_intents as intent
      where message.sender = 'agent'
        and message.client_message_id = 'panda-reply-v1:' || intent.id
  `.execute(db);

  await sql`
    create index messages_reply_to_message_id_idx
      on messages(reply_to_message_id)
      where reply_to_message_id is not null
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists messages_reply_to_message_id_idx`.execute(db);
  await sql`
    alter table messages
      drop constraint if exists messages_reply_not_self_check,
      drop constraint if exists messages_progress_correlation_check,
      drop constraint if exists messages_kind_check,
      drop column if exists reply_to_message_id,
      drop column if exists message_kind
  `.execute(db);
}
