import app from "./app";
import { logger } from "./lib/logger";
import { pool } from "@workspace/db";
import { createGracefulShutdown } from "./lib/shutdown";

export default app;

const isVercelRuntime = process.env.VERCEL === "1";

if (!isVercelRuntime) {
  const rawPort = process.env["PORT"];

  if (!rawPort) {
    throw new Error(
      "PORT environment variable is required but was not provided.",
    );
  }

  const port = Number(rawPort);

  if (Number.isNaN(port) || port <= 0) {
    throw new Error(`Invalid PORT value: "${rawPort}"`);
  }

  const server = app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exitCode = 1;
      return;
    }

    logger.info({ port }, "Server listening");
  });

  const shutdown = createGracefulShutdown({
    server,
    pool,
    logger,
    timeoutMs: Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000),
  });

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}
