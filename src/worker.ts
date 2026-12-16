import { handle } from "@astrojs/cloudflare/handler";
import { DurableObject } from "cloudflare:workers";
import { runChecks, type CheckResult } from "./lib/checks";
import type { Region } from "./lib/monitors";
import { runAllRegions } from "./lib/rounds";

/** Runs one region's probes where the object lives; see lib/rounds.ts. */
export class RegionProbe extends DurableObject<Env> {
  async run(region: Region): Promise<CheckResult[]> {
    return runChecks(region);
  }
}


/** Paths whose response depends only on the URL and the shared data: served
 *  from the Workers cache for up to a minute, so a page view costs no D1 read. */
const NEVER_CACHE = /^\/api\/(check|cron|debug|probe|suggest|partner-apply)(\/|$)/;

async function cachedFetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" || NEVER_CACHE.test(url.pathname) || url.hostname === "localhost") {
    return handle(request, env, ctx);
  }
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(url.toString(), { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;

  const res = await handle(request, env, ctx);
  if (res.status !== 200 || res.headers.has("set-cookie")) return res;
  const out = new Response(res.body, res);
  if (!out.headers.has("cache-control")) {
    out.headers.set("cache-control", "public, max-age=0, s-maxage=60");
  }
  if (/s-maxage=\d+/.test(out.headers.get("cache-control") ?? "")) {
    ctx.waitUntil(cache.put(key, out.clone()));
  }
  return out;
}

export default {
  fetch: cachedFetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runAllRegions().then((summary) => {
        const failed = summary.filter((s) => !s.ok);
        if (failed.length > 0) console.error("check round: region failures", failed);
      }),
    );
  },
} satisfies ExportedHandler<Env>;
