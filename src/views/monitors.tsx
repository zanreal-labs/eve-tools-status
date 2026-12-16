import { ExternalLink } from "lucide-react";
import {
  CATEGORIES,
  REGIONS,
  REGION_LABELS,
  type Monitor,
} from "@/lib/monitors";
import type { StatusSnapshot } from "@/lib/status";
import { HEALTH_META, RegionChips, StatusDot, monitorHealth } from "../components/ui";

/* Static shell: category cards, names, descriptions, check URLs and   */
/* region chip frames. Health labels and chip values stream in.        */

type Snap = StatusSnapshot | null;

export function MonitorsView({ data }: { data: Snap }) {
  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold tracking-tight text-zinc-100">
        Monitors
      </h1>
      <p className="mb-8 text-sm text-zinc-500">
        Every monitored endpoint with its live per-region state.
      </p>

      <div className="space-y-8">
        {CATEGORIES.map((cat) => (
          <section key={cat.id}>
            <h2 className="mb-2 text-xs font-medium uppercase tracking-widest text-zinc-500">
              {cat.name}
            </h2>
            <div className="divide-y divide-zinc-900 rounded-sm border border-zinc-800 bg-zinc-900/40">
              {cat.monitors.map((m) => (
                <MonitorCard key={m.id} monitor={m} data={data} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function MonitorCard({ monitor, data }: { monitor: Monitor; data: Snap }) {
  return (
    <div className="px-5 py-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2">
          <a
            href={`/monitors/${monitor.id}`}
            className="font-medium text-zinc-100 underline-offset-4 hover:underline"
          >
            {monitor.name}
          </a>
          <a
            href={monitor.siteUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${monitor.name}`}
            className="text-zinc-600 transition-colors hover:text-zinc-300"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </span>
        <span className="flex h-5 items-center">
          <CardHealth id={monitor.id} data={data} />
        </span>
      </div>
      <p className="mb-1 text-xs text-zinc-500">{monitor.description}</p>
      <p className="mb-3 break-all text-[11px] text-zinc-600">
        GET {monitor.url}
      </p>
      <CardChips id={monitor.id} data={data} />
    </div>
  );
}

function CardHealth({ id, data }: { id: string; data: Snap }) {
  const monitors = data?.monitors ?? {};
  const health = monitorHealth(monitors[id]);
  const meta = HEALTH_META[health];
  return (
    <span className={`flex items-center gap-2 text-sm ${meta.text}`}>
      {meta.label}
      <StatusDot health={health} />
    </span>
  );
}

function CardChips({ id, data }: { id: string; data: Snap }) {
  const monitors = data?.monitors ?? {};
  return <RegionChips s={monitors[id]} />;
}
