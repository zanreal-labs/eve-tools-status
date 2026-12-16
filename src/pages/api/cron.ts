import type { APIRoute } from "astro";
import { authorized, json } from "@/lib/db";
import { runAllRegions } from "@/lib/rounds";

/** A full round (all four regions) by hand; the cron trigger runs the same. */
export const GET: APIRoute = async ({ request }) => {
  if (!authorized(request)) return json({ error: "unauthorized" }, { status: 401 });
  const regions = await runAllRegions();
  return json({ ranAt: new Date().toISOString(), regions });
};
