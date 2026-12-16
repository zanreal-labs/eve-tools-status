# EVE Tools Status

Status page for EVE Online community tools - https://eve-tools-status.com

29 monitors across 6 categories (core services, killboards, market & industry,
maps & intel, wormholes, reference), checked every 15 minutes from 4 regions
(US East, US West, Europe, Oceania).

Runs entirely on Cloudflare: Astro on Workers, data in D1, probes in Durable
Objects. Config: [cloudflare.config.ts](cloudflare.config.ts).

## How it works

- One Cron Trigger (`*/15 * * * *`) runs a round: four `RegionProbe` Durable
  Objects, created with location hints `enam`, `wnam`, `weur` and `oc`, fetch
  every monitor URL in parallel from where they live and record status and
  latency in D1 ([src/lib/rounds.ts](src/lib/rounds.ts),
  [src/lib/checks.ts](src/lib/checks.ts)). Region ids (`iad1`, `sfo1`,
  `fra1`, `syd1`) are the ones the Vercel version used, so the history carries
  over.
- D1 tables ([migrations/](migrations/)): latest probe per monitor and
  region, daily aggregates (100 days), status-transition events, incidents
  with their timelines, suggestions, partner applications, rate limits.
- After each round the Worker rewrites two read models (`snapshots`: the status
  overview and the incident feed), so a page render reads one row.
- Pages and GET APIs are cached in the Workers cache for 60 s (badges 300 s,
  [src/worker.ts](src/worker.ts)): a visitor costs no D1 read in between.
- UI: Status (45-day uptime bars), Events (incident log), Monitors (live
  per-region state), Partners, Docs, plus a suggest-a-tool form.

## Configuration

| Binding | What |
| --- | --- |
| `DB` | D1 database `eve-tools-status` |
| `REGION_PROBE` | Durable Object namespace for the regional probes |
| `EMAIL` | Email Sending, for partner applications (`EMAIL_FROM` must be on a domain onboarded to Email Sending) |
| `CRON_SECRET` | Secret. Guards `/api/check/*`, `/api/cron`, `/api/debug`, `/api/probe` |

## Development

```sh
npm install
npx cf d1 migrations apply <database id> --local
echo "CRON_SECRET=dev" > .dev.vars
npm run dev
curl -H "Authorization: Bearer dev" http://localhost:4321/api/cron
```

## Deploy

```sh
npm run deploy                     # astro build && cf deploy --prebuilt
npx cf d1 migrations apply <database id>   # schema changes
```

Trigger a full round by hand, or review tool suggestions:

```sh
curl -H "Authorization: Bearer $CRON_SECRET" https://eve-tools-status.com/api/cron
curl -H "Authorization: Bearer $CRON_SECRET" https://eve-tools-status.com/api/debug
```

Monitors are defined in [src/lib/monitors.ts](src/lib/monitors.ts). Before
adding one, probe it with curl - sites behind aggressive bot protection may
challenge datacenter IPs and show as permanently down.

The move from Upstash used [scripts/import-upstash.mjs](scripts/import-upstash.mjs)
(Redis dump to SQL).

---

Made & powered by [ZanReal](https://zanreal.com). Not affiliated with CCP Games.
