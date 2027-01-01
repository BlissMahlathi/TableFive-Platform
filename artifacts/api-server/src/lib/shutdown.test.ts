import assert from "node:assert/strict";
import test from "node:test";
import type { Server } from "node:http";
import { createGracefulShutdown } from "./shutdown";

test("shutdown closes HTTP server and PostgreSQL pool once", async () => {
  let closeCalls = 0;
  let poolCalls = 0;
  const server = {
    close(callback: (error?: Error) => void) {
      closeCalls += 1;
      callback();
    },
  } as unknown as Server;
  const logger = {
    info() {},
    error() {},
  };
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => { poolCalls += 1; } },
    logger,
  });

  await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);
  assert.equal(closeCalls, 1);
  assert.equal(poolCalls, 1);
});

test("shutdown handles pool close errors without preventing completion", async () => {
  const server = {
    close(callback: (error?: Error) => void) {
      callback();
    },
  } as unknown as Server;
  let errorLogged = false;
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => { throw new Error("pool failed"); } },
    logger: {
      info() {},
      error() { errorLogged = true; },
    },
  });

  await shutdown("SIGTERM");
  assert.equal(errorLogged, true);
});

test("shutdown timeout closes forced connections and completes with an error exit code", async () => {
  let forcedCloseCalls = 0;
  const previousExitCode = process.exitCode;
  const server = {
    close(_callback: (error?: Error) => void) {},
    closeAllConnections() { forcedCloseCalls += 1; },
  } as unknown as Server;
  let poolCalls = 0;
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => { poolCalls += 1; } },
    logger: { info() {}, error() {} },
    timeoutMs: 20,
  });

  await shutdown("SIGTERM");
  assert.equal(forcedCloseCalls, 1);
  assert.equal(poolCalls, 1);
  assert.equal(process.exitCode, 1);
  process.exitCode = previousExitCode;
});

test("HTTP close failure is recorded and sets a non-zero exit code", async () => {
  const previousExitCode = process.exitCode;
  const server = {
    close(callback: (error?: Error) => void) {
      callback(new Error("HTTP close failed"));
    },
  } as unknown as Server;
  let httpErrorLogged = false;
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => {} },
    logger: {
      info() {},
      error(_obj) { httpErrorLogged = true; },
    },
  });

  await shutdown("SIGTERM");
  assert.equal(httpErrorLogged, true);
  assert.equal(process.exitCode, 1);
  process.exitCode = previousExitCode;
});

test("pool close failure sets a non-zero exit code", async () => {
  const previousExitCode = process.exitCode;
  const server = {
    close(callback: (error?: Error) => void) {
      callback();
    },
  } as unknown as Server;
  let poolErrorLogged = false;
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => { throw new Error("pool close failed"); } },
    logger: {
      info() {},
      error(_obj) { poolErrorLogged = true; },
    },
  });

  await shutdown("SIGTERM");
  assert.equal(poolErrorLogged, true);
  assert.equal(process.exitCode, 1);
  process.exitCode = previousExitCode;
});

test("repeated signals return the same shutdown work", async () => {
  let closeCalls = 0;
  let poolCalls = 0;
  const server = {
    close(callback: (error?: Error) => void) {
      closeCalls += 1;
      callback();
    },
  } as unknown as Server;
  const shutdown = createGracefulShutdown({
    server,
    pool: { end: async () => { poolCalls += 1; } },
    logger: { info() {}, error() {} },
  });

  const first = shutdown("SIGTERM");
  const second = shutdown("SIGINT");
  await Promise.all([first, second]);
  assert.equal(closeCalls, 1);
  assert.equal(poolCalls, 1);
});
