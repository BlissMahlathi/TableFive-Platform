import { isIP } from "node:net";

export type CallbackUrlConfig = {
  canonicalUrl?: string;
  allowedHosts?: string;
  environment?: string;
  allowHttpLocalDevelopment?: boolean;
};

export class CallbackUrlValidationError extends Error {
  constructor(readonly reason: "invalid" | "configuration") {
    super(reason === "configuration"
      ? "Payment callback configuration is unavailable"
      : "Invalid payment callback URL");
    this.name = "CallbackUrlValidationError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function isValidHostname(hostname: string): boolean {
  const address = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
  if (isIP(address)) return true;
  if (!hostname || hostname.length > 253 || hostname.endsWith(".")) return false;
  return hostname.split(".").every((label) =>
    label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

function hasUserInfo(value: string): boolean {
  const authority = value.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1];
  return Boolean(authority?.includes("@"));
}

function parseAllowedHosts(value?: string): string[] {
  if (!value?.trim()) return [];
  const entries = value.split(",").map((host) => host.trim()).filter(Boolean);
  try {
    return entries.map((entry) => {
      if (entry.includes("/") || entry.includes("@") || entry.includes("?") || entry.includes("#")) {
        throw new Error("Malformed host");
      }
      const parsed = new URL(`https://${entry}`);
      if (!isValidHostname(parsed.hostname) || parsed.port
        || parsed.pathname !== "/" || parsed.search || parsed.hash) {
        throw new Error("Malformed host");
      }
      return parsed.hostname.toLowerCase();
    });
  } catch {
    throw new CallbackUrlValidationError("configuration");
  }
}

function parseCandidate(
  value: string,
  config: CallbackUrlConfig,
  allowedHosts: string[],
  options: { configuredCanonical: boolean },
): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }

  if (!isValidHostname(url.hostname) || url.username || url.password || url.hash || hasUserInfo(value)) {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }

  const production = config.environment === "production";
  const localHttpAllowed = config.environment === "development"
    && config.allowHttpLocalDevelopment === true
    && url.protocol === "http:"
    && LOCAL_HOSTS.has(url.hostname.toLowerCase());
  if (production && url.protocol !== "https:") {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }
  if (url.protocol !== "https:" && !localHttpAllowed) {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }
  if (production && url.port) {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }

  const hostname = url.hostname.toLowerCase();
  if (allowedHosts.length > 0 && !allowedHosts.includes(hostname) && !localHttpAllowed) {
    throw new CallbackUrlValidationError(options.configuredCanonical ? "configuration" : "invalid");
  }
  if (!options.configuredCanonical && !allowedHosts.includes(hostname) && !localHttpAllowed) {
    throw new CallbackUrlValidationError("invalid");
  }
  if (!options.configuredCanonical && (url.pathname !== "/orders" || url.search)) {
    throw new CallbackUrlValidationError("invalid");
  }
  return url;
}

/**
 * Prefer the server-configured callback. A browser callback is accepted only
 * with an exact host allowlist, except explicit local HTTP development.
 */
export function resolvePaymentCallbackUrl(
  browserValue: unknown,
  config: CallbackUrlConfig,
): string {
  const allowedHosts = parseAllowedHosts(config.allowedHosts);
  const canonical = config.canonicalUrl?.trim();
  if (canonical) {
    const url = parseCandidate(canonical, config, allowedHosts, { configuredCanonical: true });
    return url.toString();
  }

  if (config.environment === "production" && allowedHosts.length === 0) {
    throw new CallbackUrlValidationError("configuration");
  }
  if (typeof browserValue !== "string" || !browserValue.trim()) {
    throw new CallbackUrlValidationError(config.environment === "production" ? "configuration" : "invalid");
  }
  const url = parseCandidate(browserValue.trim(), config, allowedHosts, { configuredCanonical: false });
  return url.toString();
}
