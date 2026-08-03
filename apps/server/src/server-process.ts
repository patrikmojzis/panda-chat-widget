import type { FastifyInstance } from 'fastify';

import { safeErrorForLog } from './server-logging.ts';

export type ShutdownSignal = 'SIGINT' | 'SIGTERM';

export type ShutdownSignalSource = {
  once: (signal: ShutdownSignal, listener: () => void) => unknown;
  removeListener: (signal: ShutdownSignal, listener: () => void) => unknown;
};

export type GracefulShutdownOptions = {
  signalSource?: ShutdownSignalSource;
  setExitCode?: (exitCode: number) => void;
};

export function installGracefulShutdown(
  app: FastifyInstance,
  options: GracefulShutdownOptions = {},
): () => void {
  const signalSource = options.signalSource ?? process;
  const setExitCode = options.setExitCode ?? ((exitCode: number) => {
    process.exitCode = exitCode;
  });
  let shuttingDown = false;

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;

    void app.close().catch((error: unknown) => {
      app.log.error({ error: safeErrorForLog(error) }, 'graceful shutdown failed');
      setExitCode(1);
    });
  };

  signalSource.once('SIGINT', shutdown);
  signalSource.once('SIGTERM', shutdown);

  return () => {
    signalSource.removeListener('SIGINT', shutdown);
    signalSource.removeListener('SIGTERM', shutdown);
  };
}
