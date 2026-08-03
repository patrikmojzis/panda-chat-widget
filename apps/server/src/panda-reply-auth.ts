import type { DatabaseClient } from './db.ts';
import { hashPandaReplyToken } from './panda-connection-crypto.ts';
import { findWidgetIdByReplyTokenHash } from './panda-widget-connections.ts';

export async function authenticatePandaReplyRequest(
  database: DatabaseClient,
  authorizationHeader: string | string[] | undefined,
): Promise<string | null> {
  if (typeof authorizationHeader !== 'string' || !authorizationHeader.startsWith('Bearer ')) {
    return null;
  }

  const candidate = authorizationHeader.slice('Bearer '.length);

  if (!/^pcwr_[A-Za-z0-9_-]{43}$/.test(candidate)) {
    return null;
  }

  return findWidgetIdByReplyTokenHash(database, hashPandaReplyToken(candidate));
}
