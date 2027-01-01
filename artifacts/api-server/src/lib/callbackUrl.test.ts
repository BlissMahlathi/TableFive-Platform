import assert from "node:assert/strict";
import test from "node:test";
import {
  CallbackUrlValidationError,
  resolvePaymentCallbackUrl,
} from "./callbackUrl";

test("accepts HTTPS callback URLs on an exact allowed hostname", () => {
  assert.equal(resolvePaymentCallbackUrl("https://pay.tablefive.example/orders", {
    environment: "production",
    allowedHosts: "tablefive.example, pay.tablefive.example",
  }), "https://pay.tablefive.example/orders");
});

test("rejects an unapproved hostname without substring matching", () => {
  assert.throws(() => resolvePaymentCallbackUrl("https://tablefive.example.attacker.test/orders", {
    environment: "production",
    allowedHosts: "tablefive.example",
  }), CallbackUrlValidationError);
});

test("rejects arbitrary redirect paths on an otherwise allowed hostname", () => {
  assert.throws(() => resolvePaymentCallbackUrl("https://tablefive.example/redirect?next=https://attacker.test", {
    environment: "production",
    allowedHosts: "tablefive.example",
  }), CallbackUrlValidationError);
});

test("rejects HTTP callbacks in production", () => {
  assert.throws(() => resolvePaymentCallbackUrl("http://tablefive.example/orders", {
    environment: "production",
    allowedHosts: "tablefive.example",
  }), CallbackUrlValidationError);
});

test("rejects production requests without a canonical URL or host allowlist", () => {
  assert.throws(() => resolvePaymentCallbackUrl("https://tablefive.example/orders", {
    environment: "production",
  }), (error: unknown) => error instanceof CallbackUrlValidationError && error.reason === "configuration");
});

test("rejects malformed URLs and URLs with credentials", () => {
  const config = { environment: "production", allowedHosts: "tablefive.example" };
  assert.throws(() => resolvePaymentCallbackUrl("https://[invalid/orders", config), CallbackUrlValidationError);
  assert.throws(() => resolvePaymentCallbackUrl("https://bad_host.example/orders", config), CallbackUrlValidationError);
  assert.throws(() => resolvePaymentCallbackUrl("https://user:pass@tablefive.example/orders", config), CallbackUrlValidationError);
  assert.throws(() => resolvePaymentCallbackUrl("https://@tablefive.example/orders", config), CallbackUrlValidationError);
});

test("uses the configured canonical callback instead of a browser override", () => {
  assert.equal(resolvePaymentCallbackUrl("https://attacker.test/redirect", {
    environment: "production",
    canonicalUrl: "https://tablefive.example/orders",
  }), "https://tablefive.example/orders");
});

test("permits local HTTP only with explicit development configuration", () => {
  const callback = "http://localhost:5173/orders";
  assert.equal(resolvePaymentCallbackUrl(callback, {
    environment: "development",
    allowHttpLocalDevelopment: true,
  }), callback);
  assert.equal(resolvePaymentCallbackUrl(callback, {
    environment: "development",
    allowedHosts: "tablefive.example",
    allowHttpLocalDevelopment: true,
  }), callback);
  assert.throws(() => resolvePaymentCallbackUrl(callback, {
    environment: "development",
  }), CallbackUrlValidationError);
  assert.throws(() => resolvePaymentCallbackUrl("http://evil.test/orders", {
    environment: "development",
    allowHttpLocalDevelopment: true,
  }), CallbackUrlValidationError);
});
