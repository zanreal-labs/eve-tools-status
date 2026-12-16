#!/usr/bin/env node
/**
 * One-off: turn a dump of the old Upstash `ets:*` keyspace into SQL for D1.
 *
 *   node scripts/import-upstash.mjs upstash-dump.json > import.sql
 *   npx wrangler d1 execute eve-tools-status --remote --file import.sql
 *
 * The dump is a JSON array of { key, type, ttlMs, value } where value is
 * HGETALL (object or flat [field, value, ...] array), LRANGE 0 -1 (array) or
 * GET (string). The statements are idempotent for the tables they fill
 * (DELETE first), so the import can be re-run right before the cutover.
 */
import { readFileSync } from "node:fs";

const dump = JSON.parse(readFileSync(process.argv[2], "utf8"));

const q = (v) =>
  v === null || v === undefined
    ? "NULL"
    : typeof v === "number"
      ? String(Math.trunc(v))
      : `'${String(v).replaceAll("'", "''")}'`;

/** @upstash/redis stores objects as JSON strings; tolerate double encoding. */
function parse(v) {
  let out = v;
  for (let i = 0; i < 2 && typeof out === "string"; i++) {
    try {
      out = JSON.parse(out);
    } catch {
      break;
    }
  }
  return out;
}

function hash(value) {
  if (Array.isArray(value)) {
    const o = {};
    for (let i = 0; i < value.length; i += 2) o[value[i]] = value[i + 1];
    return o;
  }
  return value ?? {};
}

const byKey = new Map(dump.map((e) => [e.key, e]));
const out = [];
const counts = {};
const add = (table, sql) => {
  out.push(sql);
  counts[table] = (counts[table] ?? 0) + 1;
};

out.push(
  "DELETE FROM latest;",
  "DELETE FROM last_run;",
  "DELETE FROM events;",
  "DELETE FROM day_stats;",
  "DELETE FROM incident_events;",
  "DELETE FROM incidents;",
  "DELETE FROM open_incidents;",
  "DELETE FROM suggestions;",
  "DELETE FROM partner_applications;",
  "DELETE FROM snapshots;",
);

// latest
for (const [field, raw] of Object.entries(hash(byKey.get("ets:latest")?.value))) {
  const i = field.lastIndexOf(":");
  const e = parse(raw);
  if (!e || typeof e !== "object") continue;
  add(
    "latest",
    `INSERT INTO latest (monitor_id, region, ok, status, ms, ts, maint) VALUES (${q(field.slice(0, i))}, ${q(field.slice(i + 1))}, ${e.ok ? 1 : 0}, ${q(Number(e.status) || 0)}, ${q(Number(e.ms) || 0)}, ${q(Number(e.ts) || 0)}, ${e.maint ? 1 : 0});`,
  );
}

// lastRun
for (const [region, ts] of Object.entries(hash(byKey.get("ets:lastRun")?.value))) {
  add("last_run", `INSERT INTO last_run (region, ts) VALUES (${q(region)}, ${q(Number(ts))});`);
}

// events: stored newest first; insert oldest first so ids run chronologically.
for (const raw of [...(byKey.get("ets:events")?.value ?? [])].reverse()) {
  const e = parse(raw);
  if (!e || typeof e !== "object") continue;
  add("events", `INSERT INTO events (ts, data) VALUES (${q(Number(e.ts) || 0)}, ${q(JSON.stringify(e))});`);
}

// day aggregates: ets:day:<date> → `${mid}:${region}:{total|ok|msSum}`
for (const entry of dump) {
  const m = entry.key.match(/^ets:day:(\d{4}-\d{2}-\d{2})$/);
  if (!m) continue;
  const rows = new Map();
  for (const [field, val] of Object.entries(hash(entry.value))) {
    const parts = field.split(":");
    const metric = parts.pop();
    const region = parts.pop();
    const mid = parts.join(":");
    const k = `${mid}:${region}`;
    const row = rows.get(k) ?? { mid, region, total: 0, ok: 0, msSum: 0 };
    row[metric] = Number(val) || 0;
    rows.set(k, row);
  }
  for (const r of rows.values()) {
    add(
      "day_stats",
      `INSERT INTO day_stats (date, monitor_id, region, total, ok, ms_sum) VALUES (${q(m[1])}, ${q(r.mid)}, ${q(r.region)}, ${q(r.total)}, ${q(r.ok)}, ${q(r.msSum)});`,
    );
  }
}

// incidents + their timelines
for (const entry of dump) {
  const m = entry.key.match(/^ets:incident:([^:]+)$/);
  if (!m || entry.type !== "hash") continue;
  const h = hash(entry.value);
  const id = String(h.id ?? m[1]);
  if (!h.monitorId || !h.startedAt) continue;
  add(
    "incidents",
    `INSERT OR REPLACE INTO incidents (id, monitor_id, started_at, ended_at, kind) VALUES (${q(id)}, ${q(String(h.monitorId))}, ${q(Number(h.startedAt))}, ${h.endedAt ? q(Number(h.endedAt)) : "NULL"}, ${h.kind === "maint" ? "'maint'" : "NULL"});`,
  );
  for (const raw of byKey.get(`ets:incident:${m[1]}:events`)?.value ?? []) {
    const e = parse(raw);
    if (!e || typeof e !== "object") continue;
    add(
      "incident_events",
      `INSERT INTO incident_events (incident_id, data) VALUES (${q(id)}, ${q(JSON.stringify(e))});`,
    );
  }
}

// open incident pointers (none at dump time, but keep the path)
for (const entry of dump) {
  const m = entry.key.match(/^ets:open(m?):(.+)$/);
  if (!m) continue;
  add(
    "open_incidents",
    `INSERT OR REPLACE INTO open_incidents (monitor_id, kind, incident_id) VALUES (${q(m[2])}, ${q(m[1] ? "maint" : "outage")}, ${q(parse(entry.value))});`,
  );
}

// suggestions and partner applications: newest first in Redis.
for (const raw of [...(byKey.get("ets:suggestions")?.value ?? [])].reverse()) {
  const s = parse(raw);
  if (!s || typeof s !== "object") continue;
  add(
    "suggestions",
    `INSERT INTO suggestions (ts, name, url, note) VALUES (${q(Number(s.ts) || 0)}, ${q(s.name ?? "")}, ${q(s.url ?? "")}, ${q(s.note ?? "")});`,
  );
}
for (const raw of [...(byKey.get("ets:partners")?.value ?? [])].reverse()) {
  const p = parse(raw);
  if (!p || typeof p !== "object") continue;
  add(
    "partner_applications",
    `INSERT INTO partner_applications (ts, project, url, health_url, email, contact, message) VALUES (${q(Number(p.ts) || 0)}, ${q(p.project ?? "")}, ${q(p.url ?? "")}, ${q(p.healthUrl ?? "")}, ${q(p.email ?? "")}, ${q(p.contact ?? "")}, ${q(p.message ?? "")});`,
  );
}

process.stdout.write(`${out.join("\n")}\n`);
process.stderr.write(`${JSON.stringify(counts)}\n`);
