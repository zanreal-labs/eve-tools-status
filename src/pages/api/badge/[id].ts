import type { APIRoute } from "astro";
import { MONITORS, REGIONS } from "@/lib/monitors";
import {
  HEALTH_COLORS,
  HEALTH_LABELS,
  healthFromEntries,
} from "@/lib/health";
import { rowToEntry, type LatestEntry } from "@/lib/checks";
import { db } from "@/lib/db";


// ~monospace glyph width at font-size 11 for width estimation
const CHAR_W = 6.7;
const PAD = 10;

function segment(text: string): number {
  return Math.round(text.length * CHAR_W + PAD * 2);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export const GET: APIRoute = async ({ request: req, params }) => {
  const id = params.id ?? "";
  const cleanId = id.replace(/\.svg$/, "");
  const monitor = MONITORS.find((m) => m.id === cleanId);
  if (!monitor) {
    return new Response("unknown monitor", { status: 404 });
  }

  let entries: (LatestEntry | null)[] = [];
  try {
    const rows = await db()
      .prepare("SELECT * FROM latest WHERE monitor_id = ?")
      .bind(cleanId)
      .all<Parameters<typeof rowToEntry>[0]>();
    entries = rows.results
      .filter((r) => (REGIONS as readonly string[]).includes(r.region))
      .map(rowToEntry);
  } catch {}

  const health = healthFromEntries(entries);
  const url = new URL(req.url);
  const label = (url.searchParams.get("label") || monitor.name).slice(0, 40);
  const value = HEALTH_LABELS[health];
  const color = HEALTH_COLORS[health];

  const lw = segment(label);
  const vw = segment(value);
  const w = lw + vw;
  const h = 20;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" role="img" aria-label="${esc(label)}: ${esc(value)}">
  <title>${esc(label)}: ${esc(value)}</title>
  <clipPath id="r"><rect width="${w}" height="${h}" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${lw}" height="${h}" fill="#27272a"/>
    <rect x="${lw}" width="${vw}" height="${h}" fill="${color}"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11">
    <text x="${lw / 2}" y="14" fill="#e4e4e7">${esc(label)}</text>
    <text x="${lw + vw / 2}" y="14" fill="#0a0a0a" font-weight="bold">${esc(value)}</text>
  </g>
</svg>`;

  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, s-maxage=300, stale-while-revalidate=900",
      "access-control-allow-origin": "*",
    },
  });
};
