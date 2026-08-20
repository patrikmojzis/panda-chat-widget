import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { Insertable, Selectable } from 'kysely';

import type {
  DatabaseClient,
  DatabaseExecutor,
  DatabaseSchema,
  WidgetAuthPolicy,
} from './db.ts';
import type { PandaConnectionCrypto } from './panda-connection-crypto.ts';

const IDENTITY_TOKEN_MAX_LIFETIME_SECONDS = 5 * 60;
const IDENTITY_TOKEN_CLOCK_SKEW_SECONDS = 30;
const IDENTITY_SECRET_ROTATION_GRACE_MS = 15 * 60 * 1_000;
const SUBJECT_MAX_LENGTH = 200;
const DISPLAY_NAME_MAX_LENGTH = 200;
const EMAIL_MAX_LENGTH = 320;
const ISSUER_MAX_LENGTH = 500;

export type VerifiedWidgetActor = {
  kind: 'authenticated-user';
  issuer: string;
  subject: string;
  displayName: string;
  email: string;
};

export type WidgetIdentityConfiguration = {
  authPolicy: WidgetAuthPolicy;
  issuer: string | null;
  secretConfigured: boolean;
  previousSecretValidUntil: Date | null;
  createdAt: Date | null;
  updatedAt: Date | null;
};

export type WidgetRequestIdentity =
  | { status: 'anonymous' }
  | { status: 'authenticated'; actor: VerifiedWidgetActor };

export type WidgetIdentityError =
  | 'auth_required'
  | 'identity_unavailable'
  | 'invalid_authorization'
  | 'invalid_token'
  | 'token_expired';

type WidgetIdentityProviderRow = Selectable<DatabaseSchema['widget_identity_providers']>;

export async function readWidgetIdentityConfiguration(
  database: DatabaseExecutor,
  widgetId: string,
): Promise<WidgetIdentityConfiguration> {
  const row = await database
    .selectFrom('widgets')
    .leftJoin('widget_identity_providers', 'widget_identity_providers.widget_id', 'widgets.id')
    .select([
      'widgets.auth_policy as authPolicy',
      'widget_identity_providers.issuer as issuer',
      'widget_identity_providers.active_secret_encrypted as activeSecret',
      'widget_identity_providers.previous_secret_valid_until as previousSecretValidUntil',
      'widget_identity_providers.created_at as providerCreatedAt',
      'widget_identity_providers.updated_at as providerUpdatedAt',
    ])
    .where('widgets.id', '=', widgetId)
    .executeTakeFirst();

  return {
    authPolicy: row?.authPolicy ?? 'allow-anonymous',
    issuer: row?.issuer ?? null,
    secretConfigured: Boolean(row?.activeSecret),
    previousSecretValidUntil: row?.previousSecretValidUntil ?? null,
    createdAt: row?.providerCreatedAt ?? null,
    updatedAt: row?.providerUpdatedAt ?? null,
  };
}

export async function saveWidgetIdentityConfiguration(
  database: DatabaseClient,
  crypto: PandaConnectionCrypto,
  input: { widgetId: string; authPolicy: WidgetAuthPolicy; issuer: string; now?: Date },
): Promise<{ configuration: WidgetIdentityConfiguration; identitySecret: string | null }> {
  const issuer = parseWidgetIdentityIssuer(input.issuer);
  const now = input.now ?? new Date();

  return database.transaction().execute(async (transaction) => {
    const existing = await transaction
      .selectFrom('widget_identity_providers')
      .selectAll()
      .where('widget_id', '=', input.widgetId)
      .forUpdate()
      .executeTakeFirst();
    const issuerChanged = existing?.issuer !== issuer;
    const identitySecret = !existing || issuerChanged ? crypto.generateIdentitySecret() : null;

    await transaction
      .updateTable('widgets')
      .set({ auth_policy: input.authPolicy, updated_at: now })
      .where('id', '=', input.widgetId)
      .executeTakeFirstOrThrow();

    if (!existing || issuerChanged) {
      const secret = identitySecret!;
      await transaction
        .insertInto('widget_identity_providers')
        .values({
          widget_id: input.widgetId,
          issuer,
          active_secret_encrypted: crypto.encryptIdentitySecret(secret, input.widgetId, issuer),
          previous_secret_encrypted: null,
          previous_secret_valid_until: null,
          created_at: existing?.created_at ?? now,
          updated_at: now,
        })
        .onConflict((conflict) => conflict.column('widget_id').doUpdateSet({
          issuer,
          active_secret_encrypted: crypto.encryptIdentitySecret(secret, input.widgetId, issuer),
          previous_secret_encrypted: null,
          previous_secret_valid_until: null,
          updated_at: now,
        }))
        .execute();
    }

    return {
      configuration: await readWidgetIdentityConfiguration(transaction, input.widgetId),
      identitySecret,
    };
  });
}

export async function rotateWidgetIdentitySecret(
  database: DatabaseClient,
  crypto: PandaConnectionCrypto,
  widgetId: string,
  now = new Date(),
): Promise<{ configuration: WidgetIdentityConfiguration; identitySecret: string } | null> {
  return database.transaction().execute(async (transaction) => {
    const existing = await transaction
      .selectFrom('widget_identity_providers')
      .selectAll()
      .where('widget_id', '=', widgetId)
      .forUpdate()
      .executeTakeFirst();
    if (!existing) return null;

    const identitySecret = crypto.generateIdentitySecret();
    await transaction
      .updateTable('widget_identity_providers')
      .set({
        active_secret_encrypted: crypto.encryptIdentitySecret(identitySecret, widgetId, existing.issuer),
        previous_secret_encrypted: existing.active_secret_encrypted,
        previous_secret_valid_until: new Date(now.getTime() + IDENTITY_SECRET_ROTATION_GRACE_MS),
        updated_at: now,
      })
      .where('widget_id', '=', widgetId)
      .executeTakeFirstOrThrow();

    return {
      configuration: await readWidgetIdentityConfiguration(transaction, widgetId),
      identitySecret,
    };
  });
}

export async function authenticateWidgetRequest(
  database: DatabaseExecutor,
  crypto: PandaConnectionCrypto | null,
  input: {
    widgetId: string;
    publicKey: string;
    authPolicy: WidgetAuthPolicy;
    authorization: string | undefined;
    now?: Date;
  },
): Promise<WidgetRequestIdentity | { status: 'error'; error: WidgetIdentityError }> {
  const token = readBearerToken(input.authorization);

  if (!token) {
    return input.authPolicy === 'require-authenticated'
      ? { status: 'error', error: input.authorization ? 'invalid_authorization' : 'auth_required' }
      : { status: 'anonymous' };
  }

  const provider = await readWidgetIdentityProvider(database, input.widgetId);
  if (!provider || !crypto) return { status: 'error', error: 'identity_unavailable' };

  return verifyWidgetIdentityToken(token, provider, input.publicKey, crypto, input.now ?? new Date());
}

export function verifyWidgetIdentityToken(
  token: string,
  provider: WidgetIdentityProviderRow,
  publicKey: string,
  crypto: PandaConnectionCrypto,
  now = new Date(),
): WidgetRequestIdentity | { status: 'error'; error: WidgetIdentityError } {
  const parts = token.split('.');
  if (parts.length !== 3) return { status: 'error', error: 'invalid_token' };
  const headerPart = parts[0]!;
  const payloadPart = parts[1]!;
  const signaturePart = parts[2]!;

  try {
    const header = parseJsonPart(headerPart);
    const claims = parseJsonPart(payloadPart);
    if (header.alg !== 'HS256' || (header.typ !== undefined && header.typ !== 'JWT')) {
      return { status: 'error', error: 'invalid_token' };
    }

    const signingInput = `${headerPart}.${payloadPart}`;
    const activeSecret = crypto.decryptIdentitySecret(
      provider.active_secret_encrypted,
      provider.widget_id,
      provider.issuer,
    );
    let signatureValid = verifyHs256Signature(signingInput, signaturePart, activeSecret);

    if (
      !signatureValid &&
      provider.previous_secret_encrypted &&
      provider.previous_secret_valid_until &&
      provider.previous_secret_valid_until.getTime() >= now.getTime()
    ) {
      const previousSecret = crypto.decryptIdentitySecret(
        provider.previous_secret_encrypted,
        provider.widget_id,
        provider.issuer,
      );
      signatureValid = verifyHs256Signature(signingInput, signaturePart, previousSecret);
    }

    if (!signatureValid) return { status: 'error', error: 'invalid_token' };

    const actor = validateIdentityClaims(claims, provider.issuer, publicKey, now);
    return actor.status === 'valid'
      ? { status: 'authenticated', actor: actor.actor }
      : { status: 'error', error: actor.error };
  } catch {
    return { status: 'error', error: 'invalid_token' };
  }
}

export async function getOrCreateAuthenticatedVisitorSession(
  database: DatabaseClient,
  input: { widgetId: string; actor: VerifiedWidgetActor; now?: Date },
): Promise<{ id: string; visitorKey: string }> {
  const now = input.now ?? new Date();

  return database.transaction().execute(async (transaction) => {
    const visitor = await transaction
      .insertInto('authenticated_visitors')
      .values({
        widget_id: input.widgetId,
        issuer: input.actor.issuer,
        subject: input.actor.subject,
        display_name: input.actor.displayName,
        email: input.actor.email,
        created_at: now,
        last_seen_at: now,
      })
      .onConflict((conflict) => conflict.columns(['widget_id', 'issuer', 'subject']).doUpdateSet({
        display_name: input.actor.displayName,
        email: input.actor.email,
        last_seen_at: now,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const visitorKey = createInternalVisitorKey();
    const session = await transaction
      .insertInto('visitor_sessions')
      .values({
        widget_id: input.widgetId,
        visitor_key: visitorKey,
        authenticated_visitor_id: visitor.id,
        created_at: now,
        last_seen_at: now,
      })
      .onConflict((conflict) => conflict.column('authenticated_visitor_id').doUpdateSet({ last_seen_at: now }))
      .returning(['id', 'visitor_key'])
      .executeTakeFirstOrThrow();

    return { id: session.id, visitorKey: session.visitor_key };
  });
}

export async function readAuthenticatedActorForVisitorSession(
  database: DatabaseExecutor,
  visitorSessionId: string,
): Promise<VerifiedWidgetActor | null> {
  const row = await database
    .selectFrom('visitor_sessions')
    .innerJoin('authenticated_visitors', 'authenticated_visitors.id', 'visitor_sessions.authenticated_visitor_id')
    .select([
      'authenticated_visitors.issuer as issuer',
      'authenticated_visitors.subject as subject',
      'authenticated_visitors.display_name as displayName',
      'authenticated_visitors.email as email',
    ])
    .where('visitor_sessions.id', '=', visitorSessionId)
    .executeTakeFirst();

  return row ? { kind: 'authenticated-user', ...row } : null;
}

export function parseWidgetIdentityIssuer(value: string): string {
  const issuer = value.trim();
  if (!issuer || issuer.length > ISSUER_MAX_LENGTH || /\s/.test(issuer)) {
    throw new Error('invalid widget identity issuer');
  }
  try {
    new URL(issuer);
  } catch {
    throw new Error('invalid widget identity issuer');
  }
  return issuer;
}

async function readWidgetIdentityProvider(
  database: DatabaseExecutor,
  widgetId: string,
): Promise<WidgetIdentityProviderRow | null> {
  return await database
    .selectFrom('widget_identity_providers')
    .selectAll()
    .where('widget_id', '=', widgetId)
    .executeTakeFirst() ?? null;
}

function readBearerToken(value: string | undefined): string | null {
  if (!value) return null;
  const match = /^Bearer ([^\s]+)$/.exec(value);
  return match?.[1] ?? null;
}

function parseJsonPart(value: string): Record<string, unknown> {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value) throw new Error('non-canonical JWT part');
  const parsed: unknown = JSON.parse(bytes.toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('invalid JWT part');
  return parsed as Record<string, unknown>;
}

function verifyHs256Signature(signingInput: string, encodedSignature: string, secret: string): boolean {
  const received = Buffer.from(encodedSignature, 'base64url');
  if (received.toString('base64url') !== encodedSignature) return false;
  const expected = createHmac('sha256', secret).update(signingInput).digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function validateIdentityClaims(
  claims: Record<string, unknown>,
  issuer: string,
  publicKey: string,
  now: Date,
): { status: 'valid'; actor: VerifiedWidgetActor } | { status: 'invalid'; error: 'invalid_token' | 'token_expired' } {
  if (
    claims.iss !== issuer ||
    claims.aud !== publicKey ||
    !isBoundedString(claims.sub, SUBJECT_MAX_LENGTH) ||
    !isBoundedString(claims.name, DISPLAY_NAME_MAX_LENGTH) ||
    !isBoundedString(claims.email, EMAIL_MAX_LENGTH) ||
    !Number.isSafeInteger(claims.iat) ||
    !Number.isSafeInteger(claims.exp)
  ) {
    return { status: 'invalid', error: 'invalid_token' };
  }

  const issuedAt = claims.iat as number;
  const expiresAt = claims.exp as number;
  const nowSeconds = Math.floor(now.getTime() / 1_000);
  if (
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > IDENTITY_TOKEN_MAX_LIFETIME_SECONDS ||
    issuedAt > nowSeconds + IDENTITY_TOKEN_CLOCK_SKEW_SECONDS
  ) {
    return { status: 'invalid', error: 'invalid_token' };
  }
  if (expiresAt < nowSeconds - IDENTITY_TOKEN_CLOCK_SKEW_SECONDS) {
    return { status: 'invalid', error: 'token_expired' };
  }

  return {
    status: 'valid',
    actor: {
      kind: 'authenticated-user',
      issuer,
      subject: (claims.sub as string).trim(),
      displayName: (claims.name as string).trim(),
      email: (claims.email as string).trim(),
    },
  };
}

function isBoundedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function createInternalVisitorKey(): string {
  return `pvk_${randomBytes(32).toString('base64url')}`;
}
