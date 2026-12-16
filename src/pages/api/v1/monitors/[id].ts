import type { APIRoute } from "astro";
import { json } from "@/lib/db";
import { REGION_LABELS } from "@/lib/monitors";
import { loadMonitorDetail } from "@/lib/status";
import { healthFromEntries } from "@/lib/health";


const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
};

export const OPTIONS: APIRoute = () => {
  return new Response(null, { status: 204, headers: CORS });
};

export const GET: APIRoute = async ({ params }) => {
  const id = params.id ?? "";
  let detail;
  try {
    detail = await loadMonitorDetail(id);
  } catch {
    return json(
      { error: "status data unavailable" },
      { status: 503, headers: CORS },
    );
  }
  if (!detail) {
    return json(
      { error: "unknown monitor" },
      { status: 404, headers: CORS },
    );
  }

  const { monitor, regions, uptimePct, incidents } = detail;
  return json(
    {
      generatedAt: new Date().toISOString(),
      id: monitor.id,
      name: monitor.name,
      description: monitor.description,
      siteUrl: monitor.siteUrl,
      checkUrl: monitor.url,
      health: healthFromEntries(regions.map((r) => r.latest)),
      uptime45d: uptimePct != null ? Number(uptimePct.toFixed(3)) : null,
      regions: regions.map((r) => ({
        region: r.region,
        label: REGION_LABELS[r.region],
        latest: r.latest,
        uptime45d:
          r.uptimePct != null ? Number(r.uptimePct.toFixed(3)) : null,
        avgResponseMs: r.avgMs,
      })),
      incidents: incidents.map((i) => ({
        id: i.id,
        kind: i.kind ?? "outage",
        startedAt: new Date(i.startedAt).toISOString(),
        endedAt: i.endedAt ? new Date(i.endedAt).toISOString() : null,
        page: `https://eve-tools-status.com/issues/${i.id}`,
      })),
    },
    {
      headers: {
        ...CORS,
        "cache-control": "public, s-maxage=60, stale-while-revalidate=300",
      },
    },
  );
};
