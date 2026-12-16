import { env } from "cloudflare:workers";
import { prune, type CheckResult } from "./checks";
import { REGIONS, type Region } from "./monitors";
import { refreshSnapshots } from "./status";
import type { RegionProbe } from "../worker";

/**
 * One Durable Object per check region. A Durable Object is created in (and
 * stays at) the Cloudflare location its `locationHint` asks for, so its
 * outbound fetches leave from that part of the world - which is what the
 * pinned Vercel functions (iad1, sfo1, fra1, syd1) did before. Region ids are
 * kept so the history carries over unchanged.
 */
export const LOCATION_HINTS: Record<Region, DurableObjectLocationHint> = {
  iad1: "enam",
  sfo1: "wnam",
  fra1: "weur",
  syd1: "oc",
};

function probe(region: Region) {
  const ns = env.REGION_PROBE;
  // `probe-v1-` prefix: a new name is the only way to move an object, should
  // a hint ever need to change.
  return ns.get(ns.idFromName(`probe-v1-${region}`), {
    locationHint: LOCATION_HINTS[region],
  }) as unknown as DurableObjectStub<RegionProbe>;
}

export async function runRegion(region: Region): Promise<CheckResult[]> {
  return probe(region).run(region);
}

export async function runAllRegions() {
  const outcomes = await Promise.allSettled(REGIONS.map((r) => runRegion(r)));
  await refreshSnapshots();
  await prune();
  return outcomes.map((o, i) =>
    o.status === "fulfilled"
      ? { region: REGIONS[i], ok: true, failures: o.value.filter((r) => !r.ok).length }
      : { region: REGIONS[i], ok: false, error: String(o.reason) },
  );
}

