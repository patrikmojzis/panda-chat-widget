import { Kysely, PostgresDialect } from 'kysely';
import type { ColumnType, Generated, Transaction } from 'kysely';
import { Pool } from 'pg';
import type { PoolConfig } from 'pg';

import { DEFAULT_DATABASE_POOL_MAX, type DatabaseConfig } from './config.ts';
import type { WidgetLocale } from '@panda-chat-widget/shared/widget-locale';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
type NullableText = ColumnType<string | null, string | null | undefined, string | null>;
type NullableBytes = ColumnType<Buffer | null, Buffer | null | undefined, Buffer | null>;

export type ConversationStatus = 'open' | 'closed';
export type MessageSender = 'visitor' | 'agent' | 'system';
export type MessageKind = 'message' | 'progress';
export type PandaDeliveryIntentStatus = 'queued' | 'claimed' | 'sent' | 'replied' | 'failed';
export type PandaConnectionTestStatus = 'success' | 'failed';
export type PandaGatewayMtlsCredentialState = 'pending' | 'active';
export type WidgetAuthPolicy = 'allow-anonymous' | 'require-authenticated';

export type UsersTable = {
  id: Generated<string>;
  email: string;
  password_hash: string;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type WorkspacesTable = {
  id: Generated<string>;
  owner_user_id: string;
  name: string;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type AuthSessionsTable = {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  expires_at: Timestamp;
  revoked_at: NullableTimestamp;
};

export type SitesTable = {
  id: Generated<string>;
  workspace_id: NullableText;
  name: string;
  enabled: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type WidgetsTable = {
  id: Generated<string>;
  site_id: string;
  public_key: string;
  name: string;
  assistant_display_name: Generated<string>;
  assistant_avatar_bytes: NullableBytes;
  assistant_avatar_sha256: NullableText;
  assistant_avatar_updated_at: NullableTimestamp;
  launcher_label: Generated<string>;
  launcher_icon: Generated<string>;
  welcome_title: Generated<string>;
  welcome_subtitle: Generated<string>;
  theme_color_mode: Generated<string>;
  theme_accent: Generated<string>;
  theme_radius: Generated<string>;
  locale: Generated<WidgetLocale>;
  auth_policy: Generated<WidgetAuthPolicy>;
  enabled: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type AllowedDomainsTable = {
  id: Generated<string>;
  widget_id: string;
  domain: string;
  enabled: Generated<boolean>;
  created_at: Timestamp;
};

export type VisitorSessionsTable = {
  id: Generated<string>;
  widget_id: string;
  visitor_key: string;
  authenticated_visitor_id: Generated<string | null>;
  created_at: Timestamp;
  last_seen_at: Timestamp;
};

export type WidgetIdentityProvidersTable = {
  widget_id: string;
  issuer: string;
  active_secret_encrypted: string;
  previous_secret_encrypted: NullableText;
  previous_secret_valid_until: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type AuthenticatedVisitorsTable = {
  id: Generated<string>;
  widget_id: string;
  issuer: string;
  subject: string;
  display_name: string;
  email: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
};

export type ConversationsTable = {
  id: Generated<string>;
  widget_id: string;
  visitor_session_id: NullableText;
  status: Generated<ConversationStatus>;
  created_at: Timestamp;
  updated_at: Timestamp;
  closed_at: NullableTimestamp;
};

export type MessagesTable = {
  id: Generated<string>;
  conversation_id: string;
  seq: number;
  sender: MessageSender;
  message_kind: Generated<MessageKind>;
  reply_to_message_id: NullableText;
  client_message_id: NullableText;
  body: string;
  created_at: Timestamp;
};

export type PandaDeliveryIntentsTable = {
  id: Generated<string>;
  widget_id: string;
  conversation_id: string;
  visitor_session_id: string;
  visitor_message_id: string;
  client_message_id: string;
  status: Generated<PandaDeliveryIntentStatus>;
  claimed_at: NullableTimestamp;
  claim_id: NullableText;
  lease_expires_at: NullableTimestamp;
  attempt_count: Generated<number>;
  next_attempt_at: Timestamp;
  gateway_event_id: NullableText;
  sent_at: NullableTimestamp;
  replied_at: NullableTimestamp;
  failed_at: NullableTimestamp;
  last_error_code: NullableText;
  last_http_status: ColumnType<number | null, number | null | undefined, number | null>;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type PandaWidgetConnectionsTable = {
  widget_id: string;
  gateway_base_url: string;
  event_type: string;
  oauth_client_id: string;
  oauth_client_secret_encrypted: string;
  reply_token_hash: string;
  revision: Generated<number>;
  last_test_status: ColumnType<PandaConnectionTestStatus | null, PandaConnectionTestStatus | null | undefined, PandaConnectionTestStatus | null>;
  last_tested_at: NullableTimestamp;
  last_test_error_code: NullableText;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type PandaGatewayMtlsCredentialsTable = {
  id: Generated<string>;
  widget_id: string;
  state: PandaGatewayMtlsCredentialState;
  encrypted_bundle: string;
  ca_fingerprint_sha256: string;
  client_fingerprint_sha256: string;
  not_before: Timestamp;
  not_after: Timestamp;
  last_test_status: ColumnType<PandaConnectionTestStatus | null, PandaConnectionTestStatus | null | undefined, PandaConnectionTestStatus | null>;
  last_tested_at: NullableTimestamp;
  last_test_error_code: NullableText;
  created_at: Timestamp;
  updated_at: Timestamp;
  activated_at: NullableTimestamp;
};

export type PublicWriteRateLimitBucketsTable = {
  bucket_key: string;
  route: string;
  window_started_at: Timestamp;
  request_count: number;
  expires_at: Timestamp;
};

export type DatabaseSchema = {
  users: UsersTable;
  workspaces: WorkspacesTable;
  auth_sessions: AuthSessionsTable;
  sites: SitesTable;
  widgets: WidgetsTable;
  allowed_domains: AllowedDomainsTable;
  widget_identity_providers: WidgetIdentityProvidersTable;
  authenticated_visitors: AuthenticatedVisitorsTable;
  visitor_sessions: VisitorSessionsTable;
  conversations: ConversationsTable;
  messages: MessagesTable;
  panda_delivery_intents: PandaDeliveryIntentsTable;
  panda_gateway_mtls_credentials: PandaGatewayMtlsCredentialsTable;
  panda_widget_connections: PandaWidgetConnectionsTable;
  public_write_rate_limit_buckets: PublicWriteRateLimitBucketsTable;
};

export type DatabaseClient = Kysely<DatabaseSchema>;
export type DatabaseExecutor = DatabaseClient | Transaction<DatabaseSchema>;

export function createDatabase(config: DatabaseConfig): DatabaseClient {
  const pool = new Pool(createPostgresPoolConfig(config));

  return new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool }),
  });
}

export function createPostgresPoolConfig(config: DatabaseConfig): PoolConfig {
  return {
    max: config.poolMax ?? DEFAULT_DATABASE_POOL_MAX,
    connectionString: config.caCertificate
      ? databaseUrlWithoutSslParameters(config.url)
      : config.url,
    ...(config.caCertificate
      ? { ssl: { ca: config.caCertificate, rejectUnauthorized: true } }
      : {}),
  };
}

function databaseUrlWithoutSslParameters(value: string): string {
  const url = new URL(value);
  for (const parameter of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    url.searchParams.delete(parameter);
  }
  return url.toString();
}

export async function closeDatabase(database: DatabaseClient): Promise<void> {
  await database.destroy();
}
