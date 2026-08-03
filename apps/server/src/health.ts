import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';

import type { DatabaseClient } from './db.ts';

export type HealthResponse = {
  ok: true;
};

export type ReadinessResponse = HealthResponse | {
  ok: false;
  reason: 'database_unavailable';
};

export type HealthRouteOptions = {
  database?: DatabaseClient;
  checkDatabase?: () => Promise<void>;
  readinessTimeoutMs?: number;
};

const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

export function registerHealthRoutes(app: FastifyInstance, options: HealthRouteOptions = {}): void {
  app.get('/healthz', async (): Promise<HealthResponse> => ({ ok: true }));

  const checkDatabase = options.checkDatabase ?? (
    options.database
      ? async () => {
          await sql`select 1`.execute(options.database as DatabaseClient);
        }
      : undefined
  );

  app.get('/readyz', async (_request, reply): Promise<ReadinessResponse> => {
    if (!checkDatabase) {
      return reply.status(503).send({ ok: false, reason: 'database_unavailable' });
    }

    try {
      await withTimeout(checkDatabase(), options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS);
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false, reason: 'database_unavailable' });
    }
  });
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('readiness check timed out')), timeoutMs);
        timeout.unref();
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
