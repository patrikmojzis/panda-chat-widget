import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';

import { type AuthRouteOptions, registerAuthRoutes } from './auth-routes.ts';
import { registerBuiltStaticRoutes, type BuiltStaticRouteOptions } from './built-static.ts';
import { registerConsoleStaticRoutes } from './console-static.ts';
import { registerConsoleSiteRoutes } from './console-sites.ts';
import { registerConsoleWidgetSettingsRoutes } from './console-widget-settings.ts';
import { registerPandaConnectionRoutes, type PandaConnectionRouteOptions } from './panda-connection-routes.ts';
import { registerConversationRoutes } from './conversation.ts';
import type { DatabaseClient } from './db.ts';
import {
  createConversationMessageEventEmitter,
  type ConversationMessageEventEmitter,
} from './message-events.ts';
import { registerDashboardRoutes } from './dashboard.ts';
import { registerHealthRoutes } from './health.ts';
import { registerPandaReplyRoutes, type PandaReplyRouteOptions } from './panda-reply-routes.ts';
import {
  allowAllPublicWriteRateLimit,
  type PublicWriteRateLimitHook,
} from './rate-limit.ts';
import { createSafeLoggerOptions, safeErrorForLog } from './server-logging.ts';
import { registerVisitorMessageRoutes } from './visitor-message.ts';
import { registerVisitorSessionRoutes } from './visitor-session.ts';
import { registerWidgetBootstrapRoutes } from './widget-bootstrap.ts';
import { registerWidgetAvatarRoutes } from './widget-avatar.ts';
import { registerWidgetIdentityRoutes } from './widget-identity-routes.ts';

export type BuildAppOptions = FastifyServerOptions & {
  assets?: BuiltStaticRouteOptions;
  auth?: Partial<Omit<AuthRouteOptions, 'database'>> & { secureCookies?: boolean };
  console?: { distPath?: string };
  database?: DatabaseClient;
  messageEvents?: ConversationMessageEventEmitter;
  pandaGateway?: Omit<PandaConnectionRouteOptions, 'database'> & { deliveryPoke?: () => void };
  pandaReplyIngress?: Omit<PandaReplyRouteOptions, 'database' | 'messageEvents'>;
  publicWriteRateLimit?: PublicWriteRateLimitHook;
};

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const {
    assets,
    auth,
    console: consoleOptions,
    database,
    messageEvents,
    pandaGateway,
    pandaReplyIngress,
    publicWriteRateLimit = allowAllPublicWriteRateLimit,
    ...fastifyOptions
  } = options;

  if (fastifyOptions.logger === true) {
    fastifyOptions.logger = createSafeLoggerOptions(true);
  }

  const app = Fastify(fastifyOptions);

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ error: safeErrorForLog(error) }, 'request failed');
    return reply.status(500).send({ error: 'internal_server_error' });
  });

  registerHealthRoutes(app, database ? { database } : {});
  registerBuiltStaticRoutes(app, assets);

  if (database) {
    const resolvedMessageEvents = messageEvents ?? createConversationMessageEventEmitter();
    const authOptions = {
      ...auth,
      database,
      secureCookies: auth?.secureCookies ?? false,
    };

    registerAuthRoutes(app, authOptions);
    registerDashboardRoutes(app, { database });
    registerConsoleSiteRoutes(app, { database });
    registerConsoleWidgetSettingsRoutes(app, { database });
    if (pandaGateway) registerPandaConnectionRoutes(app, { ...pandaGateway, database });
    registerConsoleStaticRoutes(
      app,
      consoleOptions?.distPath === undefined
        ? { database }
        : { database, distPath: consoleOptions.distPath },
    );
    registerWidgetBootstrapRoutes(app, { database });
    registerWidgetAvatarRoutes(app, { database });
    registerWidgetIdentityRoutes(app, { database, crypto: pandaGateway?.crypto ?? null });
    registerVisitorSessionRoutes(app, { database, publicWriteRateLimit, identityCrypto: pandaGateway?.crypto ?? null });
    registerConversationRoutes(app, { database, publicWriteRateLimit, identityCrypto: pandaGateway?.crypto ?? null });
    registerPandaReplyRoutes(app, { ...pandaReplyIngress, database, messageEvents: resolvedMessageEvents });
    registerVisitorMessageRoutes(app, {
      database,
      messageEvents: resolvedMessageEvents,
      publicWriteRateLimit,
      pandaConnectionCrypto: pandaGateway?.crypto ?? null,
      pandaGatewayAvailable: Boolean(pandaGateway?.crypto && pandaGateway.publicAppOrigin),
      ...(pandaGateway?.deliveryPoke ? { pandaDeliveryPoke: pandaGateway.deliveryPoke } : {}),
    });
  }

  return app;
}
