import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table panda_gateway_mtls_credentials (
      id uuid primary key default gen_random_uuid(),
      widget_id uuid not null references panda_widget_connections(widget_id) on delete cascade,
      state text not null,
      encrypted_bundle text not null,
      ca_fingerprint_sha256 text not null,
      client_fingerprint_sha256 text not null,
      not_before timestamptz not null,
      not_after timestamptz not null,
      last_test_status text,
      last_tested_at timestamptz,
      last_test_error_code text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      activated_at timestamptz,
      constraint panda_gateway_mtls_credentials_state_check check (state in ('pending', 'active')),
      constraint panda_gateway_mtls_credentials_test_status_check
        check (last_test_status is null or last_test_status in ('success', 'failed')),
      constraint panda_gateway_mtls_credentials_fingerprint_check check (
        ca_fingerprint_sha256 ~ '^[0-9a-f]{64}$' and
        client_fingerprint_sha256 ~ '^[0-9a-f]{64}$'
      ),
      constraint panda_gateway_mtls_credentials_validity_check check (not_after > not_before),
      constraint panda_gateway_mtls_credentials_activation_check check (
        (state = 'pending' and activated_at is null) or
        (state = 'active' and activated_at is not null)
      ),
      unique (widget_id, state)
    )
  `.execute(db);

  await sql`
    create index panda_gateway_mtls_credentials_widget_id_idx
      on panda_gateway_mtls_credentials(widget_id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists panda_gateway_mtls_credentials`.execute(db);
}
