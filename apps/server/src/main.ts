import { startServerRuntime } from './server-runtime.ts';
import { installGracefulShutdown } from './server-process.ts';

const runtime = await startServerRuntime();

if (runtime) {
  installGracefulShutdown(runtime.app);
}

if (runtime) {
  const { rotateSalesPanda } = await import('./rotate-salespanda.ts');
  void rotateSalesPanda(runtime).catch(() => runtime.app.log.error('SalesPanda mTLS rotation stopped'));
}
