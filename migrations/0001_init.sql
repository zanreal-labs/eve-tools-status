-- EVE Tools Status on D1. Replaces the Upstash Redis `ets:*` keyspace.
-- Redis key -> table:
--   ets:latest                -> latest
--   ets:lastRun               -> last_run
--   ets:events                -> events (newest 100 kept)
--   ets:day:<date>            -> day_stats (100 days kept)
--   ets:incident:<id>         -> incidents
--   ets:incident:<id>:events  -> incident_events
--   ets:incidents             -> incidents ordered by started_at
--   ets:open:<mid>            -> open_incidents (kind 'outage')
--   ets:openm:<mid>           -> open_incidents (kind 'maint')
--   ets:suggestions           -> suggestions
--   ets:partners              -> partner_applications
--   ets:rl:<hash>             -> rate_limits

CREATE TABLE latest (
  monitor_id TEXT NOT NULL,
  region TEXT NOT NULL,
  ok INTEGER NOT NULL,
  status INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  maint INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (monitor_id, region)
);

CREATE TABLE last_run (
  region TEXT PRIMARY KEY,
  ts INTEGER NOT NULL
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);

CREATE TABLE day_stats (
  date TEXT NOT NULL,
  monitor_id TEXT NOT NULL,
  region TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  ms_sum INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, monitor_id, region)
);

CREATE TABLE incidents (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  kind TEXT
);
CREATE INDEX incidents_started_at ON incidents (started_at DESC);
CREATE INDEX incidents_monitor ON incidents (monitor_id, started_at DESC);

CREATE TABLE open_incidents (
  monitor_id TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'outage' | 'maint'
  incident_id TEXT NOT NULL,
  PRIMARY KEY (monitor_id, kind)
);

CREATE TABLE incident_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX incident_events_incident ON incident_events (incident_id, id);

CREATE TABLE suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE partner_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  project TEXT NOT NULL,
  url TEXT NOT NULL,
  health_url TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT ''
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Precomputed read models, rewritten after every check round so a page
-- render reads one row instead of thousands of day_stats rows.
CREATE TABLE snapshots (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
