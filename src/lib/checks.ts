import { MONITORS, REGIONS, type Region } from "./monitors";
import { db, DAY_RETENTION_DAYS, EVENTS_MAX, INCIDENTS_MAX } from "./db";

export type CheckResult = {
  monitorId: string;
  ok: boolean;
  status: number;
  latencyMs: number;
  maint?: boolean;
};

export type LatestEntry = {
  ok: boolean;
  status: number;
  ms: number;
  ts: number;
  maint?: boolean;
};

export type StatusEvent = {
  ts: number;
  monitorId: string;
  region: Region;
  ok: boolean;
  status: number;
  incidentId?: string;
  /** Planned-maintenance event: ok=false → started, ok=true → ended. */
  maint?: boolean;
};

export const CHECK_TIMEOUT_MS = 10_000;
/** Pause between the two attempts. Long enough to separate them into two
 *  independent rounds, short enough that a down monitor does not hold the
 *  whole region batch - and every other probe with it - open for seconds. */
export const RETRY_DELAY_MS = 500;
export const USER_AGENT =
  "Mozilla/5.0 (compatible; EveToolsStatusBot/1.0; +https://eve-tools-status.com/docs)";
/** How much of a response body a probe reads before it gives up on the rest.
 *  The body is read at all so latency reflects a full response and not just
 *  headers; 1 MiB clears every monitored body but one (largest ~2.4 MB). */
export const MAX_BODY_BYTES = 1_048_576;

/** Read at most `MAX_BODY_BYTES` of a response, then let the rest go. */
export async function drainBody(res: Response): Promise<void> {
  if (!res.body) return;
  const reader = res.body.getReader();
  let read = 0;
  try {
    while (read < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) return;
      read += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function attempt(
  monitorId: string,
  url: string,
  timeoutMs: number,
): Promise<CheckResult> {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "*/*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await drainBody(res).catch(() => undefined);
    return {
      monitorId,
      ok: res.status >= 200 && res.status < 400,
      status: res.status,
      latencyMs: Date.now() - started,
    };
  } catch {
    return { monitorId, ok: false, status: 0, latencyMs: Date.now() - started };
  }
}

async function checkOne(
  monitorId: string,
  url: string,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<CheckResult> {
  const first = await attempt(monitorId, url, timeoutMs);
  if (first.ok) return first;
  // One retry after a short pause - a single slow round shouldn't page as down.
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  return attempt(monitorId, url, timeoutMs);
}

function inMaintenanceWindow(m: (typeof MONITORS)[number], ts: number): boolean {
  if (!m.maintenance) return false;
  const d = new Date(ts);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minute >= m.maintenance.fromMinute && minute < m.maintenance.toMinute;
}

type LatestRow = {
  monitor_id: string;
  region: string;
  ok: number;
  status: number;
  ms: number;
  ts: number;
  maint: number;
};

export function rowToEntry(r: LatestRow): LatestEntry {
  return {
    ok: r.ok === 1,
    status: r.status,
    ms: r.ms,
    ts: r.ts,
    ...(r.maint === 1 ? { maint: true } : {}),
  };
}

/** Probe every monitor from this isolate and record the round in D1.
 *  Runs inside the region's Durable Object, so the fetches leave from the
 *  Cloudflare location that object lives in. */
export async function runChecks(region: Region): Promise<CheckResult[]> {
  const d1 = db();
  const [rawResults, prevRows] = await Promise.all([
    Promise.all(MONITORS.map((m) => checkOne(m.id, m.url, m.timeoutMs))),
    d1
      .prepare("SELECT * FROM latest WHERE region = ?")
      .bind(region)
      .all<LatestRow>()
      .then((r) => r.results),
  ]);
  const prevByMonitor = new Map(prevRows.map((r) => [r.monitor_id, rowToEntry(r)]));

  // Failures inside a planned-maintenance window count as maintenance, not
  // outage: no incident, no uptime penalty, distinct UI state.
  const results = rawResults.map((res) => {
    const m = MONITORS.find((mm) => mm.id === res.monitorId);
    if (!res.ok && m && inMaintenanceWindow(m, Date.now())) {
      return { ...res, ok: true, maint: true };
    }
    return res;
  });

  const now = Date.now();
  const date = new Date(now).toISOString().slice(0, 10);

  // Status transitions vs the previous run in this region.
  const events: StatusEvent[] = [];
  for (const res of results) {
    const prev = prevByMonitor.get(res.monitorId) ?? null;
    const prevOk = prev?.ok ?? null;
    const prevMaint = prev?.maint ?? false;
    const base = { ts: now, monitorId: res.monitorId, region, status: res.status };
    if (res.maint) {
      if (!prevMaint) events.push({ ...base, ok: false, maint: true });
    } else if (prevMaint) {
      if (res.ok) events.push({ ...base, ok: true, maint: true });
      else events.push({ ...base, ok: false });
    } else {
      const isTransition = prevOk === null ? !res.ok : prevOk !== res.ok;
      if (isTransition) events.push({ ...base, ok: res.ok });
    }
  }

  // Incident bookkeeping - permalink pages live off these records.
  // Maintenance and outage incidents use separate open pointers and id
  // prefixes ("<mid>-m<ts>" vs "<mid>-<ts>").
  for (const e of events) {
    const kind = e.maint ? "maint" : "outage";
    if (!e.ok) {
      const candidate = `${e.monitorId}-${e.maint ? "m" : ""}${now}`;
      // D1 serialises writes, so the first region to report claims the slot.
      const claimed = await d1
        .prepare(
          "INSERT INTO open_incidents (monitor_id, kind, incident_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING incident_id",
        )
        .bind(e.monitorId, kind, candidate)
        .first<{ incident_id: string }>();
      let id = candidate;
      if (claimed) {
        await d1
          .prepare(
            "INSERT OR IGNORE INTO incidents (id, monitor_id, started_at, kind) VALUES (?, ?, ?, ?)",
          )
          .bind(id, e.monitorId, now, e.maint ? "maint" : null)
          .run();
      } else {
        const open = await d1
          .prepare("SELECT incident_id FROM open_incidents WHERE monitor_id = ? AND kind = ?")
          .bind(e.monitorId, kind)
          .first<{ incident_id: string }>();
        id = open?.incident_id ?? candidate;
      }
      e.incidentId = id;
    } else {
      const open = await d1
        .prepare("SELECT incident_id FROM open_incidents WHERE monitor_id = ? AND kind = ?")
        .bind(e.monitorId, kind)
        .first<{ incident_id: string }>();
      if (open) e.incidentId = open.incident_id;
    }
  }

  const stmts: D1PreparedStatement[] = [];
  const upsertLatest = d1.prepare(
    `INSERT INTO latest (monitor_id, region, ok, status, ms, ts, maint) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (monitor_id, region) DO UPDATE SET ok = excluded.ok, status = excluded.status,
       ms = excluded.ms, ts = excluded.ts, maint = excluded.maint`,
  );
  const upsertDay = d1.prepare(
    `INSERT INTO day_stats (date, monitor_id, region, total, ok, ms_sum) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT (date, monitor_id, region) DO UPDATE SET total = total + 1,
       ok = ok + excluded.ok, ms_sum = ms_sum + excluded.ms_sum`,
  );
  for (const res of results) {
    stmts.push(
      upsertLatest.bind(
        res.monitorId,
        region,
        res.ok ? 1 : 0,
        res.status,
        res.latencyMs,
        now,
        res.maint ? 1 : 0,
      ),
    );
    // Planned-maintenance probes don't count towards availability at all.
    if (!res.maint) {
      stmts.push(upsertDay.bind(date, res.monitorId, region, res.ok ? 1 : 0, res.latencyMs));
    }
  }
  stmts.push(
    d1
      .prepare(
        "INSERT INTO last_run (region, ts) VALUES (?, ?) ON CONFLICT (region) DO UPDATE SET ts = excluded.ts",
      )
      .bind(region, now),
  );
  for (const e of events) {
    const json = JSON.stringify(e);
    stmts.push(d1.prepare("INSERT INTO events (ts, data) VALUES (?, ?)").bind(now, json));
    if (e.incidentId) {
      stmts.push(
        d1
          .prepare("INSERT INTO incident_events (incident_id, data) VALUES (?, ?)")
          .bind(e.incidentId, json),
      );
    }
  }
  if (events.length > 0) {
    stmts.push(
      d1
        .prepare(
          "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
        )
        .bind(EVENTS_MAX),
    );
  }
  await d1.batch(stmts);

  // Close incidents whose monitor is now healthy in every region.
  for (const e of events) {
    if (!e.ok || !e.incidentId) continue;
    const rows = (
      await d1
        .prepare("SELECT * FROM latest WHERE monitor_id = ?")
        .bind(e.monitorId)
        .all<LatestRow>()
    ).results
      .filter((r) => (REGIONS as readonly string[]).includes(r.region))
      .map(rowToEntry);
    const done = e.maint ? rows.every((v) => !v.maint) : rows.every((v) => v.ok);
    if (done) {
      await d1.batch([
        d1.prepare("UPDATE incidents SET ended_at = ? WHERE id = ?").bind(now, e.incidentId),
        d1
          .prepare("DELETE FROM open_incidents WHERE monitor_id = ? AND kind = ?")
          .bind(e.monitorId, e.maint ? "maint" : "outage"),
      ]);
    }
  }

  return results;
}

/** Retention, once per round: day aggregates past 100 days, the incident
 *  list past 500 (as the old LTRIM did) with their timelines. */
export async function prune(): Promise<void> {
  const d1 = db();
  const cutoff = new Date(Date.now() - DAY_RETENTION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await d1.batch([
    d1.prepare("DELETE FROM day_stats WHERE date < ?").bind(cutoff),
    d1
      .prepare(
        `DELETE FROM incident_events WHERE incident_id IN (
           SELECT id FROM incidents WHERE id NOT IN (SELECT id FROM incidents ORDER BY started_at DESC LIMIT ?)
         )`,
      )
      .bind(INCIDENTS_MAX),
    d1
      .prepare(
        "DELETE FROM incidents WHERE id NOT IN (SELECT id FROM incidents ORDER BY started_at DESC LIMIT ?)",
      )
      .bind(INCIDENTS_MAX),
    d1.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(Date.now()),
  ]);
}
