import { MONITORS, REGIONS, type Monitor, type Region } from "./monitors";
import { db } from "./db";
import { rowToEntry, type LatestEntry, type StatusEvent } from "./checks";

export type { LatestEntry, StatusEvent };

export type DayStat = {
  date: string;
  total: number;
  ok: number;
  fail: number;
};

export type MonitorStatus = {
  monitorId: string;
  latest: Partial<Record<Region, LatestEntry>>;
  days: DayStat[]; // oldest → newest
  uptimePct: number | null;
};

export const HISTORY_DAYS = 45;

function dateStr(offsetDays: number): string {
  return new Date(Date.now() - offsetDays * 86_400_000).toISOString().slice(0, 10);
}

function historyDates(): string[] {
  return Array.from({ length: HISTORY_DAYS }, (_, i) => dateStr(HISTORY_DAYS - 1 - i));
}

function parseEvents(rows: { data: string }[]): StatusEvent[] {
  const out: StatusEvent[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.data));
    } catch {}
  }
  return out;
}

export type StatusSnapshot = {
  monitors: Record<string, MonitorStatus>;
  lastRun: number | null;
  events: StatusEvent[];
  openIncidents: Record<string, string>;
};

type DayRow = { date: string; monitor_id: string; region: string; total: number; ok: number; ms_sum: number };

export async function computeStatus(): Promise<StatusSnapshot> {
  const d1 = db();
  const dates = historyDates();
  const [latestRows, lastRunRows, eventRows, openRows, dayRows] = await d1.batch([
    d1.prepare("SELECT * FROM latest"),
    d1.prepare("SELECT region, ts FROM last_run"),
    d1.prepare("SELECT data FROM events ORDER BY id DESC LIMIT 20"),
    d1.prepare("SELECT monitor_id, incident_id FROM open_incidents WHERE kind = 'outage'"),
    d1
      .prepare(
        "SELECT date, monitor_id, SUM(total) AS total, SUM(ok) AS ok FROM day_stats WHERE date >= ? GROUP BY date, monitor_id",
      )
      .bind(dates[0]),
  ]);

  const latestBy = new Map<string, LatestEntry>();
  for (const r of latestRows.results as Parameters<typeof rowToEntry>[0][]) {
    latestBy.set(`${r.monitor_id}:${r.region}`, rowToEntry(r));
  }
  const dayBy = new Map<string, { total: number; ok: number }>();
  for (const r of dayRows.results as DayRow[]) {
    dayBy.set(`${r.monitor_id}:${r.date}`, { total: Number(r.total), ok: Number(r.ok) });
  }

  const openIncidents: Record<string, string> = {};
  for (const r of openRows.results as { monitor_id: string; incident_id: string }[]) {
    openIncidents[r.monitor_id] = r.incident_id;
  }

  const monitors: Record<string, MonitorStatus> = {};
  for (const m of MONITORS) {
    const latest: Partial<Record<Region, LatestEntry>> = {};
    for (const region of REGIONS) {
      const e = latestBy.get(`${m.id}:${region}`);
      if (e) latest[region] = e;
    }
    const days: DayStat[] = dates.map((date) => {
      const d = dayBy.get(`${m.id}:${date}`) ?? { total: 0, ok: 0 };
      return { date, total: d.total, ok: d.ok, fail: d.total - d.ok };
    });
    const grandTotal = days.reduce((s, d) => s + d.total, 0);
    const grandOk = days.reduce((s, d) => s + d.ok, 0);
    monitors[m.id] = {
      monitorId: m.id,
      latest,
      days,
      uptimePct: grandTotal > 0 ? (grandOk / grandTotal) * 100 : null,
    };
  }

  const runTimestamps = (lastRunRows.results as { ts: number }[]).map((r) => Number(r.ts)).filter(Boolean);
  return {
    monitors,
    lastRun: runTimestamps.length ? Math.max(...runTimestamps) : null,
    events: parseEvents(eventRows.results as { data: string }[]),
    openIncidents,
  };
}

/** Read model first (one row); a live computation when it is missing or
 *  older than one check cycle, e.g. right after a deploy. */
export async function loadStatus(): Promise<StatusSnapshot> {
  const row = await db()
    .prepare("SELECT data, updated_at FROM snapshots WHERE key = 'status'")
    .first<{ data: string; updated_at: number }>();
  if (row && Date.now() - row.updated_at < 20 * 60_000) {
    const snap = JSON.parse(row.data) as StatusSnapshot;
    // A snapshot taken just before midnight UTC still has yesterday as its
    // last day; the bars shift by one at the next round.
    return snap;
  }
  return computeStatus();
}

export type RegionDayStat = DayStat & { avgMs: number | null };

export type RegionDetail = {
  region: Region;
  latest: LatestEntry | null;
  days: RegionDayStat[];
  uptimePct: number | null;
  avgMs: number | null;
};

export type IncidentSummary = {
  id: string;
  startedAt: number;
  endedAt?: number;
  kind?: "maint";
};

export type MonitorDetail = {
  monitor: Monitor;
  regions: RegionDetail[];
  days: DayStat[]; // aggregated across regions
  uptimePct: number | null;
  openIncidentId: string | null;
  incidents: IncidentSummary[];
};

type IncidentRow = {
  id: string;
  monitor_id: string;
  started_at: number;
  ended_at: number | null;
  kind: string | null;
};

/** Resolves to null for an unknown monitor id. */
export async function loadMonitorDetail(monitorId: string): Promise<MonitorDetail | null> {
  const monitor = MONITORS.find((m) => m.id === monitorId);
  if (!monitor) return null;

  const d1 = db();
  const dates = historyDates();
  const [latestRows, openRow, incidentRows, dayRows] = await d1.batch([
    d1.prepare("SELECT * FROM latest WHERE monitor_id = ?").bind(monitorId),
    d1
      .prepare("SELECT incident_id FROM open_incidents WHERE monitor_id = ? AND kind = 'outage'")
      .bind(monitorId),
    d1
      .prepare("SELECT * FROM incidents WHERE monitor_id = ? ORDER BY started_at DESC LIMIT 15")
      .bind(monitorId),
    d1
      .prepare("SELECT * FROM day_stats WHERE monitor_id = ? AND date >= ?")
      .bind(monitorId, dates[0]),
  ]);

  const latestBy = new Map<string, LatestEntry>();
  for (const r of latestRows.results as Parameters<typeof rowToEntry>[0][]) {
    latestBy.set(r.region, rowToEntry(r));
  }
  const dayBy = new Map<string, DayRow>();
  for (const r of dayRows.results as DayRow[]) dayBy.set(`${r.region}:${r.date}`, r);

  const regions: RegionDetail[] = REGIONS.map((region) => {
    const days: RegionDayStat[] = dates.map((date) => {
      const h = dayBy.get(`${region}:${date}`);
      const total = Number(h?.total ?? 0);
      const ok = Number(h?.ok ?? 0);
      const msSum = Number(h?.ms_sum ?? 0);
      return {
        date,
        total,
        ok,
        fail: total - ok,
        avgMs: total > 0 ? Math.round(msSum / total) : null,
      };
    });
    const total = days.reduce((s, d) => s + d.total, 0);
    const okCount = days.reduce((s, d) => s + d.ok, 0);
    const msSum = days.reduce((s, d) => s + (d.avgMs != null ? d.avgMs * d.total : 0), 0);
    return {
      region,
      latest: latestBy.get(region) ?? null,
      days,
      uptimePct: total > 0 ? (okCount / total) * 100 : null,
      avgMs: total > 0 ? Math.round(msSum / total) : null,
    };
  });

  const days: DayStat[] = dates.map((date, i) => {
    let total = 0;
    let ok = 0;
    for (const rd of regions) {
      total += rd.days[i].total;
      ok += rd.days[i].ok;
    }
    return { date, total, ok, fail: total - ok };
  });
  const grandTotal = days.reduce((s, d) => s + d.total, 0);
  const grandOk = days.reduce((s, d) => s + d.ok, 0);

  return {
    monitor,
    regions,
    days,
    uptimePct: grandTotal > 0 ? (grandOk / grandTotal) * 100 : null,
    openIncidentId:
      (openRow.results[0] as { incident_id: string } | undefined)?.incident_id ?? null,
    incidents: (incidentRows.results as IncidentRow[]).map((r) => ({
      id: r.id,
      startedAt: Number(r.started_at),
      endedAt: r.ended_at ? Number(r.ended_at) : undefined,
      kind: r.kind === "maint" ? ("maint" as const) : undefined,
    })),
  };
}

export type IncidentFeedItem = {
  id: string;
  monitorId: string;
  kind: "outage" | "maint";
  startedAt: number;
  endedAt: number | null;
  /** Regions that reported the failure/maintenance. */
  regions: Region[];
  /** Sample failure signature, e.g. "HTTP 503" or "timeout"; null for maint. */
  reason: string | null;
};

/** Full incident history for the events page - everything within the
 *  uptime window, newest 200 incidents at most. */
export async function computeIncidentFeed(windowDays = HISTORY_DAYS): Promise<IncidentFeedItem[]> {
  const d1 = db();
  const cutoff = Date.now() - windowDays * 86_400_000;
  const [incRows, evRows] = await d1.batch([
    d1
      .prepare(
        "SELECT * FROM incidents WHERE started_at >= ? ORDER BY started_at DESC LIMIT 200",
      )
      .bind(cutoff),
    d1
      .prepare(
        `SELECT incident_id, data FROM incident_events WHERE incident_id IN (
           SELECT id FROM incidents WHERE started_at >= ? ORDER BY started_at DESC LIMIT 200
         ) ORDER BY id`,
      )
      .bind(cutoff),
  ]);
  const eventsBy = new Map<string, StatusEvent[]>();
  for (const r of evRows.results as { incident_id: string; data: string }[]) {
    const list = eventsBy.get(r.incident_id) ?? [];
    try {
      list.push(JSON.parse(r.data));
    } catch {}
    eventsBy.set(r.incident_id, list);
  }

  const items: IncidentFeedItem[] = (incRows.results as IncidentRow[]).map((r) => {
    const down = (eventsBy.get(r.id) ?? []).filter((e) => !e.ok);
    const sample = down[0];
    const isMaint = r.kind === "maint";
    return {
      id: r.id,
      monitorId: r.monitor_id,
      kind: isMaint ? "maint" : "outage",
      startedAt: Number(r.started_at),
      endedAt: r.ended_at ? Number(r.ended_at) : null,
      regions: [...new Set(down.map((e) => e.region))],
      reason:
        isMaint || !sample ? null : sample.status > 0 ? `HTTP ${sample.status}` : "timeout",
    };
  });
  return items.sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));
}

export async function loadIncidentFeed(): Promise<IncidentFeedItem[]> {
  const row = await db()
    .prepare("SELECT data, updated_at FROM snapshots WHERE key = 'feed'")
    .first<{ data: string; updated_at: number }>();
  if (row && Date.now() - row.updated_at < 20 * 60_000) {
    return JSON.parse(row.data) as IncidentFeedItem[];
  }
  return computeIncidentFeed();
}

/** Rewrite the read models; called once after every check round. */
export async function refreshSnapshots(): Promise<void> {
  const [status, feed] = await Promise.all([computeStatus(), computeIncidentFeed()]);
  const d1 = db();
  const now = Date.now();
  const put = d1.prepare(
    "INSERT INTO snapshots (key, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
  );
  await d1.batch([
    put.bind("status", JSON.stringify(status), now),
    put.bind("feed", JSON.stringify(feed), now),
  ]);
}

export type IncidentDetail = {
  meta: { id: string; monitorId: string; startedAt: number; endedAt?: number; kind?: "maint" };
  events: StatusEvent[];
};

const ID_RE = /^[a-z0-9]+-m?\d+$/;

export async function loadIncident(id: string): Promise<IncidentDetail | null> {
  if (!ID_RE.test(id)) return null;
  const d1 = db();
  const [metaRows, evRows] = await d1.batch([
    d1.prepare("SELECT * FROM incidents WHERE id = ?").bind(id),
    d1.prepare("SELECT data FROM incident_events WHERE incident_id = ? ORDER BY id LIMIT 200").bind(id),
  ]);
  const meta = metaRows.results[0] as IncidentRow | undefined;
  if (!meta) return null;
  return {
    meta: {
      id: meta.id,
      monitorId: meta.monitor_id,
      startedAt: Number(meta.started_at),
      endedAt: meta.ended_at ? Number(meta.ended_at) : undefined,
      kind: meta.kind === "maint" ? "maint" : undefined,
    },
    events: parseEvents(evRows.results as { data: string }[]),
  };
}
