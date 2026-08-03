import { startServerRuntime } from './server-runtime.ts';
import { installGracefulShutdown } from './server-process.ts';

const runtime = await startServerRuntime();

if (runtime) {
  installGracefulShutdown(runtime.app);
}
