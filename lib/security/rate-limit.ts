import { NextRequest } from "next/server";

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

// Maximum number of tracked IPs to prevent memory exhaustion from IP rotation attacks
const MAX_RATE_LIMIT_ENTRIES = 50_000;

const rateLimitStore = new Map<string, RateLimitRecord>();

// Cleanup stale records periodically
// unref(): housekeeping must never keep the process alive (blocks graceful shutdown and test runs)
setInterval(() => {
  const now = Date.now();
  rateLimitStore.forEach((record, key) => {
    if (now > record.resetTime) {
      rateLimitStore.delete(key);
    }
  });
}, 60000).unref?.();

/**
 * Extracts the client IP from request headers.
 *
 * Only values written by your own proxy can be trusted. Clients can send X-Forwarded-For themselves and
 * proxies append to it, so only its last entry counts. Behind a CDN that entry is the CDN's address:
 * set CLIENT_IP_HEADER to the header the CDN overwrites (Cloudflare: cf-connecting-ip).
 */
export function getClientIp(req: NextRequest): string {
  // Set TRUST_PROXY=false when not behind a trusted reverse proxy so spoofed headers are ignored
  if (process.env.TRUST_PROXY === "false") return "127.0.0.1";
  const named = process.env.CLIENT_IP_HEADER;
  const rawIp =
    (named && req.headers.get(named)) ||
    req.headers.get("x-forwarded-for")?.split(",").pop() ||
    req.headers.get("x-real-ip") ||
    "";
  // Sanitize IP to valid IPv4 / IPv6 character set and length to prevent memory abuse
  const cleanIp = rawIp.replace(/[^a-fA-F0-9.:%]/g, "").slice(0, 45);
  return cleanIp || "127.0.0.1";
}

export function checkRateLimit(
  req: NextRequest,
  options: {
    prefix: string;
    maxRequests: number;
    windowMs: number;
    /** Count against this instead of the client IP, e.g. the account being signed in to */
    id?: string;
  }
): { success: boolean; remaining: number; reset: number } {
  const key = `${options.prefix}:${options.id ?? getClientIp(req)}`;
  const now = Date.now();

  const record = rateLimitStore.get(key);

  if (!record || now > record.resetTime) {
    // Evict oldest entry if at capacity to prevent memory exhaustion
    if (rateLimitStore.size >= MAX_RATE_LIMIT_ENTRIES && !rateLimitStore.has(key)) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey !== undefined) {
        rateLimitStore.delete(oldestKey);
      }
    }
    rateLimitStore.set(key, {
      count: 1,
      resetTime: now + options.windowMs,
    });
    return {
      success: true,
      remaining: options.maxRequests - 1,
      reset: Math.ceil(options.windowMs / 1000),
    };
  }

  if (record.count >= options.maxRequests) {
    const secondsRemaining = Math.max(1, Math.ceil((record.resetTime - now) / 1000));
    return {
      success: false,
      remaining: 0,
      reset: secondsRemaining,
    };
  }

  record.count += 1;
  return {
    success: true,
    remaining: options.maxRequests - record.count,
    reset: Math.ceil((record.resetTime - now) / 1000),
  };
}
