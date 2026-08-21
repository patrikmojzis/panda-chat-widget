import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table widgets
      add column locale text not null default 'en',
      add column assistant_avatar_bytes bytea,
      add column assistant_avatar_sha256 text,
      add column assistant_avatar_updated_at timestamptz,
      add constraint widgets_locale_check check (locale in ('auto', 'en', 'sk', 'cs')),
      add constraint widgets_assistant_avatar_consistency_check check (
        (assistant_avatar_bytes is null and assistant_avatar_sha256 is null and assistant_avatar_updated_at is null) or
        (assistant_avatar_bytes is not null and assistant_avatar_sha256 is not null and assistant_avatar_updated_at is not null)
      ),
      add constraint widgets_assistant_avatar_sha256_check check (
        assistant_avatar_sha256 is null or assistant_avatar_sha256 ~ '^[0-9a-f]{64}$'
      )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table widgets
      drop constraint if exists widgets_assistant_avatar_sha256_check,
      drop constraint if exists widgets_assistant_avatar_consistency_check,
      drop constraint if exists widgets_locale_check,
      drop column if exists assistant_avatar_updated_at,
      drop column if exists assistant_avatar_sha256,
      drop column if exists assistant_avatar_bytes,
      drop column if exists locale
  `.execute(db);
}
