import type { APIRoute } from "astro";
import { authorized, json } from "@/lib/db";
import { REGIONS, type Region } from "@/lib/monitors";
import { runRegion } from "@/lib/rounds";
import { refreshSnapshots } from "@/lib/status";

/** One region's round by hand. The schedule runs all four from the Worker's
 *  cron trigger (src/worker.ts), not through here. */
export const GET: APIRoute = async ({ request, params }) => {
  if (!authorized(request)) return json({ error: "unauthorized" }, { status: 401 });
  const region = params.region as Region;
  if (!REGIONS.includes(region)) return json({ error: "unknown region" }, { status: 404 });
  const results = await runRegion(region);
  await refreshSnapshots();
  return json({ region, checked: results.length, failures: results.filter((r) => !r.ok) });
};
