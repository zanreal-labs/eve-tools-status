import { bindings, defineConfig, exports, triggers } from "cf/config";

/**
 * eve-tools-status.com on Cloudflare Workers (moved from Vercel + Upstash).
 *
 * - Pages and API: Astro (src/pages), entry src/worker.ts.
 * - Data: D1 `eve-tools-status` (schema in migrations/, applied with
 *   `cf d1 migrations apply <database id>`).
 * - Checks: one cron round every quarter hour runs the probes in four
 *   Durable Objects (`RegionProbe`) pinned with location hints to US East,
 *   US West, Europe and Oceania (src/lib/rounds.ts).
 * - Secret: CRON_SECRET (`cf secret put CRON_SECRET`) guards /api/check/*,
 *   /api/cron, /api/debug and /api/probe.
 * - E-mail: partner applications go to PARTNER_CONTACT_EMAIL through Email
 *   Sending, from a sender on eve-tools-status.com. Every application is also
 *   stored in D1, so a send failure loses nothing.
 */
export default defineConfig({
  accountId: "69353fd5061e25efdb27edd17afce9d2",
  worker: {
    name: "eve-tools-status",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./src/worker.ts",
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true, issues: { enabled: true }, traces: { enabled: true } },
    domains: ["eve-tools-status.com"],
    triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
    env: {
      PARTNER_CONTACT_EMAIL: bindings.text("m.janota@zanreal.com"),
      EMAIL_FROM: bindings.text("notifications@eve-tools-status.com"),
      CRON_SECRET: bindings.secret(),
      DB: bindings.d1({
        name: "eve-tools-status",
        id: "a2da8ab7-c7a8-47ad-8377-4247316280c0",
      }),
      EMAIL: bindings.sendEmail({}),
      REGION_PROBE: bindings.durableObject({
        worker: "eve-tools-status",
        exportName: "RegionProbe",
      }),
      ASSETS: bindings.assets(),
    },
    exports: {
      RegionProbe: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
