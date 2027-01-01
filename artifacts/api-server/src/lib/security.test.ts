import assert from "node:assert/strict";
import test from "node:test";
import { createRateLimiter } from "../middlewares/security";

test("rate limiter enforces maximum requests per window and resets after expiry", () => {
  const limiter = createRateLimiter({ windowMs: 1_000, max: 2 });
  assert.equal(limiter.check("client-a", 0).allowed, true);
  assert.equal(limiter.check("client-a", 100).allowed, true);
  assert.equal(limiter.check("client-a", 200).allowed, false);
  assert.equal(limiter.check("client-b", 200).allowed, true);
  assert.equal(limiter.check("client-a", 1_001).allowed, true);
});
