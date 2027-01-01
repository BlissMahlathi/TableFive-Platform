import type { NextFunction, Request, Response } from "express";

const isProduction = () => process.env.NODE_ENV === "production";

/**
 * Security headers for every response. The API only serves JSON and
 * already-processed images, so the CSP can be maximally strict: nothing may
 * load, embed or submit anywhere. The HTML app has its own policy (see below).
 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  if (isProduction()) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

/** Rate limiter with bounded memory: expired windows are swept periodically. */
export function createRateLimiter({ windowMs, max }: { windowMs: number; max: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let lastSweep = Date.now();

  function sweep(now: number): void {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) hits.delete(key);
    }
    // Hard ceiling: if a flood created too many distinct keys, drop the oldest.
    if (hits.size > 10_000) {
      const excess = hits.size - 10_000;
      let removed = 0;
      for (const key of hits.keys()) {
        if (removed >= excess) break;
        hits.delete(key);
        removed += 1;
      }
    }
  }

  return {
    check(key: string, now = Date.now()): { allowed: boolean; remaining: number; resetAt: number } {
      sweep(now);
      const current = hits.get(key);
      if (!current || now >= current.resetAt) {
        const entry = { count: 1, resetAt: now + windowMs };
        hits.set(key, entry);
        return { allowed: true, remaining: Math.max(0, max - 1), resetAt: entry.resetAt };
      }
      current.count += 1;
      const allowed = current.count <= max;
      return { allowed, remaining: Math.max(0, max - current.count), resetAt: current.resetAt };
    },
    middleware(req: Request, res: Response, next: NextFunction): void {
      const ip = req.ip || req.socket.remoteAddress || "unknown";
      const result = this.check(ip);
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      if (!result.allowed) {
        res.status(429).json({ error: "Too many requests. Please slow down and try again." });
        return;
      }
      next();
    },
  };
}

export const apiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 180 });
