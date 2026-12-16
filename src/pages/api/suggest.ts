import type { APIRoute } from "astro";
import { allowRequest, db, ipHash as hashIp, json } from "@/lib/db";


const MAX_PER_HOUR = 5;

export const POST: APIRoute = async ({ request: req }) => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { name, url, note } = (body ?? {}) as Record<string, unknown>;

  if (typeof name !== "string" || name.trim().length < 2 || name.length > 100) {
    return json(
      { error: "Tool name is required (2–100 chars)" },
      { status: 400 },
    );
  }
  if (typeof url !== "string" || url.length > 300 || !/^https?:\/\/\S+\.\S+/.test(url)) {
    return json(
      { error: "A valid http(s) URL is required" },
      { status: 400 },
    );
  }
  if (note !== undefined && (typeof note !== "string" || note.length > 500)) {
    return json({ error: "Note too long (max 500)" }, { status: 400 });
  }

  const ipHash = await hashIp(req);
  if (!(await allowRequest(`ets:rl:${ipHash}`, MAX_PER_HOUR))) {
    return json(
      { error: "Too many suggestions — try again later" },
      { status: 429 },
    );
  }

  await db()
    .prepare("INSERT INTO suggestions (ts, name, url, note) VALUES (?, ?, ?, ?)")
    .bind(Date.now(), name.trim(), url.trim(), typeof note === "string" ? note.trim() : "")
    .run();

  return json({ ok: true });
};
