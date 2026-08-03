import { createHash } from 'node:crypto';

import { sql } from 'kysely';

import type { PublicWriteRateLimitConfig } from './config.ts';
import type { DatabaseClient } from './db.ts';

export type PublicWriteRateLimitRoute = 'visitor_session_create' | 'conversation_create' | 'message_create';

export type PublicWriteRateLimitInput = {
  route: PublicWriteRateLimitRoute;
  publicKey: string;
  clientAddress: string;
  visitorKey?: string;
  visitorSessionId?: string;
  conversationId?: string;
  clientMessageId?: string;
};

export type PublicWriteRateLimitDecision =
  | {
      allowed: true;
    }
  | {
      allowed: false;
      reason: 'too_many_requests';
      retryAfterSeconds: number;
    };

export type RateLimitErrorResponse = {
  error: 'rate_limited';
  reason: 'too_many_requests';
};

export type PublicWriteRateLimitHook = (
  input: PublicWriteRateLimitInput,
) => PublicWriteRateLimitDecision | Promise<PublicWriteRateLimitDecision>;

export const allowAllPublicWriteRateLimit: PublicWriteRateLimitHook = () => ({ allowed: true });

export type DatabasePublicWriteRateLimitOptions = PublicWriteRateLimitConfig & {
  now?: () => Date;
};

export function createDatabasePublicWriteRateLimit(
  database: DatabaseClient,
  options: DatabasePublicWriteRateLimitOptions,
): PublicWriteRateLimitHook {
  const now = options.now ?? (() => new Date());

  return async (input) => {
    const checkedAt = now();
    const windowStartedAt = checkedAt;
    const windowCutoff = new Date(checkedAt.getTime() - options.windowMs);
    const expiresAt = new Date(checkedAt.getTime() + options.windowMs);
    const bucketKey = hashRateLimitBucket(input);

    const result = await sql<{ request_count: number; window_started_at: Date | string }>`
      with expired as (
        delete from public_write_rate_limit_buckets
        where bucket_key in (
          select bucket_key
          from public_write_rate_limit_buckets
          where expires_at < ${checkedAt}
          order by expires_at asc
          limit 100
        )
      )
      insert into public_write_rate_limit_buckets (
        bucket_key,
        route,
        window_started_at,
        request_count,
        expires_at
      ) values (
        ${bucketKey},
        ${input.route},
        ${windowStartedAt},
        1,
        ${expiresAt}
      )
      on conflict (bucket_key) do update set
        route = excluded.route,
        window_started_at = case
          when public_write_rate_limit_buckets.window_started_at <= ${windowCutoff}
            then excluded.window_started_at
          else public_write_rate_limit_buckets.window_started_at
        end,
        request_count = case
          when public_write_rate_limit_buckets.window_started_at <= ${windowCutoff}
            then 1
          else public_write_rate_limit_buckets.request_count + 1
        end,
        expires_at = case
          when public_write_rate_limit_buckets.window_started_at <= ${windowCutoff}
            then excluded.expires_at
          else public_write_rate_limit_buckets.expires_at
        end
      returning request_count, window_started_at
    `.execute(database);

    const row = result.rows[0];
    if (!row) {
      throw new Error('Public write rate-limit bucket did not return a row');
    }

    if (Number(row.request_count) <= options.maxRequests) {
      return { allowed: true };
    }

    const resetAt = new Date(row.window_started_at).getTime() + options.windowMs;
    return {
      allowed: false,
      reason: 'too_many_requests',
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt - checkedAt.getTime()) / 1_000)),
    };
  };
}

export function hashRateLimitBucket(input: PublicWriteRateLimitInput): string {
  return createHash('sha256')
    .update([input.route, input.clientAddress, input.publicKey].join('\0'))
    .digest('hex');
}

export function toRateLimitErrorResponse(
  decision: Extract<PublicWriteRateLimitDecision, { allowed: false }>,
): RateLimitErrorResponse {
  return { error: 'rate_limited', reason: decision.reason };
}
