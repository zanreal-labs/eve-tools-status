import { Timer } from "lucide-react";

/** Countdown to the next quarter hour (UTC), when the cron runs. Rendered as
 *  a placeholder; the ticking is done by the layout's clock script. */
export function NextCheck() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
      <Timer className="h-3.5 w-3.5" aria-hidden />
      next check in{" "}
      <span data-next-check className="tabular-nums text-zinc-300">
        --:--
      </span>
    </span>
  );
}
