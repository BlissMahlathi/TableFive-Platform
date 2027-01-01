import type { Server } from "node:http";

export type ShutdownLogger = {
  info: (obj: Record<string, unknown>, message: string) => void;
  error: (obj: Record<string, unknown>, message: string) => void;
};

type ClosablePool = {
  end(): Promise<void>;
};

export function createGracefulShutdown(input: {
  server: Server;
  pool: ClosablePool;
  logger: ShutdownLogger;
  timeoutMs?: number;
}) {
  let shutdownPromise: Promise<void> | null = null;

  return function shutdown(signal: string): Promise<void> {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = runShutdown(signal);
    return shutdownPromise;
  };

  async function runShutdown(signal: string): Promise<void> {
    input.logger.info({ signal }, "Server shutting down");
    let failed = false;
    const timeoutMs = Number.isInteger(input.timeoutMs) && (input.timeoutMs ?? 0) > 0
      ? input.timeoutMs!
      : 10_000;

    let resolveTimeout: (() => void) | null = null;
    const timeoutBarrier = new Promise<void>((resolve) => {
      resolveTimeout = resolve;
    });
    const timeout = setTimeout(() => {
      failed = true;
      input.logger.error({ timeoutMs }, "Shutdown timeout reached");
      input.server.closeAllConnections?.();
      resolveTimeout?.();
    }, timeoutMs);
    timeout.unref();

    const httpClose = new Promise<"closed" | "failed">((resolve) => {
      try {
        input.server.close((error) => {
          if (error) {
            failed = true;
            input.logger.error({ err: error }, "HTTP server close failed");
            resolve("failed");
            return;
          }
          resolve("closed");
        });
      } catch (error) {
        failed = true;
        input.logger.error({ err: error }, "HTTP server close failed");
        resolve("failed");
      }
    });

    await Promise.race([httpClose, timeoutBarrier.then(() => "timeout" as const)]);
    clearTimeout(timeout);
    resolveTimeout = null;

    try {
      await input.pool.end();
    } catch (error) {
      failed = true;
      input.logger.error({ err: error }, "PostgreSQL pool close failed");
    }

    process.exitCode = failed ? 1 : 0;
  }
}
