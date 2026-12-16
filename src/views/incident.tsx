import { ArrowLeft } from "lucide-react";
import { MONITORS, REGION_LABELS, type Region } from "@/lib/monitors";
import type { IncidentDetail } from "@/lib/status";
import { utc } from "../components/ui";


function durationText(startedAt: number, endedAt?: number): string {
  const ms = (endedAt ?? Date.now()) - Number(startedAt);
  const mins = Math.max(1, Math.round(ms / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h}h ${mins % 60}m`;
}

export function IncidentView({ data }: { data: IncidentDetail }) {
  return (
    <div>
      <a
        href="/events"
        className="inline-flex items-center gap-1.5 text-xs uppercase tracking-wider text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        All events
      </a>
      <div className="mt-4">
        <IncidentBody data={data} />
      </div>
    </div>
  );
}

function IncidentBody({ data }: { data: IncidentDetail }) {
  const { meta, events } = data;
  const monitor = MONITORS.find((m) => m.id === meta.monitorId);
  const tool = monitor?.name ?? meta.monitorId;
  const startedAt = Number(meta.startedAt);
  const endedAt = meta.endedAt ? Number(meta.endedAt) : undefined;
  const resolved = Boolean(endedAt);
  const isMaint = meta.kind === "maint";
  const affected = [...new Set(events.filter((e) => !e.ok).map((e) => e.region))];

  return (
    <div>
      <div className="mb-1 flex items-center gap-3">
        <span
          className={`inline-block h-2.5 w-2.5 rounded-full ${
            isMaint ? "bg-cyan-400" : resolved ? "bg-emerald-500" : "bg-red-500"
          }`}
        />
        <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
          <a
            href={`/monitors/${meta.monitorId}`}
            className="underline-offset-4 hover:underline"
          >
            {tool}
          </a>{" "}
          {isMaint ? "planned maintenance" : "outage"}
        </h1>
        <span
          className={`rounded-sm border px-2 py-0.5 text-xs uppercase tracking-wider ${
            isMaint
              ? "border-cyan-500/40 text-cyan-400"
              : resolved
                ? "border-emerald-500/40 text-emerald-400"
                : "border-red-500/40 text-red-400"
          }`}
        >
          {isMaint
            ? resolved
              ? "Completed"
              : "In progress"
            : resolved
              ? "Resolved"
              : "Ongoing"}
        </span>
      </div>
      <p className="mb-8 text-sm text-zinc-500">
        {monitor?.description}
        {monitor && " · "}
        {isMaint ? "started" : "detected"} {utc(startedAt)}
        {resolved &&
          ` · ${isMaint ? "completed" : "resolved"} ${utc(endedAt!)}`}{" "}
        · duration {durationText(startedAt, endedAt)}
      </p>

      <h2 className="mb-2 text-xs font-medium uppercase tracking-widest text-zinc-500">
        Affected regions
      </h2>
      <div className="mb-8 flex flex-wrap gap-2">
        {affected.map((r) => (
          <span
            key={r}
            className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-400"
          >
            {REGION_LABELS[r as Region] ?? r}
          </span>
        ))}
      </div>

      <h2 className="mb-2 text-xs font-medium uppercase tracking-widest text-zinc-500">
        Timeline
      </h2>
      <div className="divide-y divide-zinc-900 rounded-sm border border-zinc-800 bg-zinc-900/40">
        {events.map((e, i) => (
          <div
            key={`${e.ts}-${e.region}-${i}`}
            className="flex items-center justify-between gap-3 px-5 py-3 text-sm"
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  e.maint
                    ? "bg-cyan-400"
                    : e.ok
                      ? "bg-emerald-500"
                      : "bg-red-500"
                }`}
              />
              <span
                className={
                  e.maint
                    ? "text-cyan-400"
                    : e.ok
                      ? "text-emerald-400"
                      : "text-red-400"
                }
              >
                {e.maint
                  ? e.ok
                    ? "maintenance ended"
                    : "maintenance started"
                  : e.ok
                    ? "recovered"
                    : e.status > 0
                      ? `down (HTTP ${e.status})`
                      : "down (timeout)"}
              </span>
              <span className="text-xs text-zinc-500">
                from {REGION_LABELS[e.region as Region] ?? e.region}
              </span>
            </div>
            <span className="whitespace-nowrap text-xs tabular-nums text-zinc-500">
              {utc(e.ts)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
