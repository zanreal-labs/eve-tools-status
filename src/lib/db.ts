import { env } from "cloudflare:workers";

export function db(): D1Database {
  return env.DB;
}

export const DAY_RETENTION_DAYS = 100;
export const EVENTS_MAX = 100;
export const INCIDENTS_MAX = 500;

export function authorized(req: Request): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Truncated one-way hash of the caller's IP, as before. */
export async function ipHash(req: Request): Promise<string> {
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  return (await sha256Hex(ip)).slice(0, 12);
}

/** Fixed one-hour window counter. Returns false once `max` is exceeded. */
export async function allowRequest(key: string, max: number): Promise<boolean> {
  const now = Date.now();
  const row = await db()
    .prepare(
      `INSERT INTO rate_limits (key, count, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN rate_limits.expires_at < ?3 THEN 1 ELSE rate_limits.count + 1 END,
         expires_at = CASE WHEN rate_limits.expires_at < ?3 THEN ?2 ELSE rate_limits.expires_at END
       RETURNING count`,
    )
    .bind(key, now + 3_600_000, now)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= max;
}
