import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { allowRequest, db, ipHash as hashIp, json } from "@/lib/db";


const MAX_PER_HOUR = 3;

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
const isUrl = (s: string) => /^https?:\/\/\S+\.\S+/.test(s);

export const POST: APIRoute = async ({ request: req }) => {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON" }, { status: 400 });
  }

  const project = String(body.project ?? "").trim();
  const url = String(body.url ?? "").trim();
  const healthUrl = String(body.healthUrl ?? "").trim();
  const email = String(body.email ?? "").trim();
  const contact = String(body.contact ?? "").trim();
  const message = String(body.message ?? "").trim();
  const website = String(body.website ?? "").trim(); // honeypot

  if (project.length < 2 || project.length > 100) {
    return json(
      { error: "Project name is required (2–100 chars)" },
      { status: 400 },
    );
  }
  if (!isUrl(url) || url.length > 300) {
    return json(
      { error: "A valid project URL is required" },
      { status: 400 },
    );
  }
  if (healthUrl && (!isUrl(healthUrl) || healthUrl.length > 300)) {
    return json(
      { error: "Health endpoint must be a valid http(s) URL" },
      { status: 400 },
    );
  }
  if (!isEmail(email) || email.length > 160) {
    return json(
      { error: "A valid contact e-mail is required" },
      { status: 400 },
    );
  }
  if (contact.length > 160 || message.length > 2000) {
    return json({ error: "Message too long" }, { status: 400 });
  }
  // Honeypot tripped — pretend success.
  if (website.length > 0) {
    return json({ ok: true });
  }

  const ipHash = await hashIp(req);
  if (!(await allowRequest(`ets:rl:partner:${ipHash}`, MAX_PER_HOUR))) {
    return json(
      { error: "Too many applications — try again later" },
      { status: 429 },
    );
  }

  const application = {
    ts: Date.now(),
    project,
    url,
    healthUrl,
    email,
    contact,
    message,
  };

  // Always keep a copy in D1, even when e-mail delivery is down.
  await db()
    .prepare(
      "INSERT INTO partner_applications (ts, project, url, health_url, email, contact, message) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(application.ts, project, url, healthUrl, email, contact, message)
    .run();

  if (env.EMAIL && env.EMAIL_FROM && env.PARTNER_CONTACT_EMAIL) {
    try {
      const html = `
        <h2>Partner application — EVE Tools Status</h2>
        <table cellpadding="6" style="border-collapse:collapse">
          <tr><td><b>Project</b></td><td>${esc(project)}</td></tr>
          <tr><td><b>URL</b></td><td>${esc(url)}</td></tr>
          <tr><td><b>Health endpoint</b></td><td>${esc(healthUrl || "—")}</td></tr>
          <tr><td><b>E-mail</b></td><td>${esc(email)}</td></tr>
          <tr><td><b>EVE char / Discord</b></td><td>${esc(contact || "—")}</td></tr>
        </table>
        <p style="white-space:pre-wrap">${esc(message || "(no message)")}</p>`;
      await env.EMAIL.send({
        from: { email: env.EMAIL_FROM, name: "EVE Tools Status" },
        to: env.PARTNER_CONTACT_EMAIL,
        ...(isEmail(email) ? { replyTo: email } : {}),
        subject: `[eve-tools-status] Partner application: ${project}`,
        html,
        text: `Partner application

Project: ${project}
URL: ${url}
Health: ${healthUrl || "-"}
E-mail: ${email}
Contact: ${contact || "-"}

${message}`,
      });
    } catch (err) {
      // Application is already stored in D1; log and continue.
      console.error("partner-apply: e-mail send failed", err);
    }
  }

  return json({ ok: true });
};
