import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import {
  installGracefulShutdown,
  type ShutdownSignal,
  type ShutdownSignalSource,
} from './server-process.ts';

test('graceful shutdown closes the app once for SIGTERM and SIGINT', async () => {
  const signals = createFakeSignalSource();
  let closeCount = 0;
  const app = {
    close: async () => { closeCount += 1; },
    log: { error: () => undefined },
  } as unknown as FastifyInstance;

  installGracefulShutdown(app, { signalSource: signals });
  signals.emit('SIGTERM');
  signals.emit('SIGINT');
  await Promise.resolve();

  assert.equal(closeCount, 1);
});

test('graceful shutdown reports close failures through the exit code', async () => {
  const signals = createFakeSignalSource();
  const exitCodes: number[] = [];
  const errors: unknown[] = [];
  const app = {
    close: async () => { throw new Error('close failed'); },
    log: { error: (error: unknown) => errors.push(error) },
  } as unknown as FastifyInstance;

  installGracefulShutdown(app, {
    signalSource: signals,
    setExitCode: (exitCode) => exitCodes.push(exitCode),
  });
  signals.emit('SIGINT');
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(exitCodes, [1]);
  assert.equal(errors.length, 1);
});

test('graceful shutdown listeners can be removed', async () => {
  const signals = createFakeSignalSource();
  let closeCount = 0;
  const app = {
    close: async () => { closeCount += 1; },
    log: { error: () => undefined },
  } as unknown as FastifyInstance;

  const remove = installGracefulShutdown(app, { signalSource: signals });
  remove();
  signals.emit('SIGTERM');
  await Promise.resolve();

  assert.equal(closeCount, 0);
});

type FakeSignalSource = ShutdownSignalSource & {
  emit: (signal: ShutdownSignal) => void;
};

function createFakeSignalSource(): FakeSignalSource {
  const listeners = new Map<ShutdownSignal, Set<() => void>>();

  return {
    once: (signal, listener) => {
      listeners.set(signal, new Set([listener]));
    },
    removeListener: (signal, listener) => {
      listeners.get(signal)?.delete(listener);
    },
    emit: (signal) => {
      const callbacks = [...(listeners.get(signal) ?? [])];
      listeners.delete(signal);
      for (const callback of callbacks) callback();
    },
  };
}
