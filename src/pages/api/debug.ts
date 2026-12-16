import type { APIRoute } from "astro";
import { authorized, db, json } from "@/lib/db";

export const GET: APIRoute = async ({ request }) => {
  if (!authorized(request)) return json({ error: "unauthorized" }, { status: 401 });
  const d1 = db();
  const [latest, lastRun, events, suggestions, partners, counts] = await d1.batch([
    d1.prepare("SELECT COUNT(*) AS n FROM latest"),
    d1.prepare("SELECT region, ts FROM last_run"),
    d1.prepare("SELECT COUNT(*) AS n FROM events"),
    d1.prepare("SELECT ts, name, url, note FROM suggestions ORDER BY id DESC LIMIT 50"),
    d1.prepare("SELECT COUNT(*) AS n FROM partner_applications"),
    d1.prepare(
      "SELECT (SELECT COUNT(*) FROM incidents) AS incidents, (SELECT COUNT(*) FROM day_stats) AS dayStats, (SELECT COUNT(*) FROM open_incidents) AS openIncidents",
    ),
  ]);
  const n = (r: D1Result) => (r.results[0] as { n: number } | undefined)?.n ?? 0;
  return json({
    latestLen: n(latest),
    lastRun: Object.fromEntries(
      (lastRun.results as { region: string; ts: number }[]).map((r) => [r.region, r.ts]),
    ),
    eventCount: n(events),
    suggestions: suggestions.results,
    partnerApplications: n(partners),
    counts: counts.results[0],
  });
};
