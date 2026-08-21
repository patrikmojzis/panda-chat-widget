import type { FastifyInstance } from 'fastify';

import type { DatabaseClient } from './db.ts';
import { readPublicWidgetKey } from './request-validation.ts';
import { findWidgetByPublicKey } from './widget-lookup.ts';

const SHA256_PNG_PATTERN = /^([0-9a-f]{64})\.png$/;

export function registerWidgetAvatarRoutes(app: FastifyInstance, options: { database: DatabaseClient }): void {
  app.get<{ Params: { publicKey: string; sha256: string } }>(
    '/api/widgets/:publicKey/avatar/:sha256',
    async (request, reply) => {
      const publicKey = readPublicWidgetKey(request.params);
      const digest = SHA256_PNG_PATTERN.exec(request.params.sha256)?.[1];

      if (publicKey.status === 'invalid' || !digest) {
        return reply.status(400).send({ error: 'invalid_widget_avatar_request' });
      }

      const widgetLookup = await findWidgetByPublicKey(options.database, publicKey.publicKey);
      if (widgetLookup.status === 'not_found') return reply.status(404).send({ error: 'widget_not_found' });
      if (widgetLookup.status === 'disabled') {
        return reply.status(403).send({ error: 'widget_disabled', reason: widgetLookup.reason });
      }

      const avatar = await options.database
        .selectFrom('widgets')
        .select(['assistant_avatar_bytes', 'assistant_avatar_sha256'])
        .where('id', '=', widgetLookup.widget.id)
        .where('assistant_avatar_sha256', '=', digest)
        .executeTakeFirst();

      if (!avatar?.assistant_avatar_bytes) return reply.status(404).send({ error: 'widget_avatar_not_found' });

      return reply
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .header('Content-Type', 'image/png')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cross-Origin-Resource-Policy', 'same-origin')
        .send(avatar.assistant_avatar_bytes);
    },
  );
}
