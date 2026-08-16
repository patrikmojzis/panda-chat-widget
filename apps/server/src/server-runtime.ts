import type { FastifyInstance } from 'fastify';

import { buildApp, type BuildAppOptions } from './app.ts';
import {
  loadConfig,
  loadDatabaseConfig,
  type DatabaseConfig,
  type ServerConfig,
} from './config.ts';
import {
  closeDatabase,
  createDatabase,
  type DatabaseClient,
} from './db.ts';
import { listen, type ListenOptions } from './listen.ts';
import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';
import { createPandaGatewayClient } from './panda-gateway-client.ts';
import { createPandaMtlsCertificateIssuer } from './panda-mtls-certificate.ts';
import {
  startPandaDeliveryWorker,
  type PandaDeliveryWorker,
  type PandaDeliveryWorkerOptions,
} from './panda-delivery-worker.ts';
import { createDatabasePublicWriteRateLimit } from './rate-limit.ts';
import { safeErrorForLog } from './server-logging.ts';

export type ServerRuntime = {
  app: FastifyInstance;
  config: ServerConfig;
  database: DatabaseClient;
  pandaDeliveryWorker: PandaDeliveryWorker | null;
};

export type ServerRuntimeDependencies = {
  buildApp?: (options: BuildAppOptions) => FastifyInstance;
  closeDatabase?: (database: DatabaseClient) => Promise<void>;
  createDatabase?: (config: DatabaseConfig) => DatabaseClient;
  listen?: (app: FastifyInstance, options: ListenOptions) => Promise<string>;
  loadConfig?: () => ServerConfig;
  loadDatabaseConfig?: () => DatabaseConfig;
  setExitCode?: (exitCode: number) => void;
  startPandaDeliveryWorker?: (options: PandaDeliveryWorkerOptions) => PandaDeliveryWorker;
};

export async function startServerRuntime(dependencies: ServerRuntimeDependencies = {}): Promise<ServerRuntime | null> {
  const resolved = resolveDependencies(dependencies);
  const config = resolved.loadConfig();
  const database = resolved.createDatabase(resolved.loadDatabaseConfig());
  const crypto = config.pandaGateway.credentialsMasterKey
    ? createPandaConnectionCrypto(config.pandaGateway.credentialsMasterKey)
    : null;
  const gatewayClient = createPandaGatewayClient();
  let pandaDeliveryWorker: PandaDeliveryWorker | null = null;
  const app = resolved.buildApp({
    logger: config.logger,
    trustProxy: config.trustProxy,
    database,
    auth: config.auth,
    pandaGateway: {
      crypto,
      certificateIssuer: createPandaMtlsCertificateIssuer(),
      gatewayClient,
      publicAppOrigin: config.pandaGateway.publicAppOrigin,
      deliveryPoke: () => pandaDeliveryWorker?.poke(),
    },
    publicWriteRateLimit: createDatabasePublicWriteRateLimit(database, config.publicWriteRateLimit),
  });

  app.addHook('onClose', async () => {
    await pandaDeliveryWorker?.stop();
    await resolved.closeDatabase(database);
  });

  try {
    await resolved.listen(app, config.listen);

    if (crypto && config.pandaGateway.publicAppOrigin) {
      pandaDeliveryWorker = resolved.startPandaDeliveryWorker({
        database,
        crypto,
        gatewayClient,
        publicAppOrigin: config.pandaGateway.publicAppOrigin,
        logger: app.log,
      });
    }

    return { app, config, database, pandaDeliveryWorker };
  } catch (error) {
    app.log.error({ error: safeErrorForLog(error) }, 'server failed to start');
    await closeAppAfterStartFailure(app);
    resolved.setExitCode(1);

    return null;
  }
}

function resolveDependencies(dependencies: ServerRuntimeDependencies): Required<ServerRuntimeDependencies> {
  return {
    buildApp: dependencies.buildApp ?? buildApp,
    closeDatabase: dependencies.closeDatabase ?? closeDatabase,
    createDatabase: dependencies.createDatabase ?? createDatabase,
    listen: dependencies.listen ?? listen,
    loadConfig: dependencies.loadConfig ?? loadConfig,
    loadDatabaseConfig: dependencies.loadDatabaseConfig ?? loadDatabaseConfig,
    setExitCode: dependencies.setExitCode ?? ((exitCode) => {
      process.exitCode = exitCode;
    }),
    startPandaDeliveryWorker: dependencies.startPandaDeliveryWorker ?? startPandaDeliveryWorker,
  };
}

async function closeAppAfterStartFailure(app: FastifyInstance): Promise<void> {
  try {
    await app.close();
  } catch (error) {
    app.log.error({ error: safeErrorForLog(error) }, 'server cleanup failed after start failure');
  }
}
