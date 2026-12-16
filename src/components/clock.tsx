const ZONES: { label: string; tz: string; accent?: boolean }[] = [
  { label: "EVE Time", tz: "UTC", accent: true },
  { label: "US East", tz: "America/New_York" },
  { label: "US West", tz: "America/Los_Angeles" },
  { label: "Europe", tz: "Europe/Berlin" },
  { label: "Oceania", tz: "Australia/Sydney" },
  { label: "Local", tz: "local", accent: true },
];

/** World clock strip. Static markup; the layout's clock script fills in the
 *  times every second (`data-clock-tz`). */
export function Clock() {
  return (
    <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-zinc-800 bg-zinc-800/60 sm:grid-cols-3 lg:grid-cols-6">
      {ZONES.map((z) => (
        <div key={z.label} className="flex flex-col gap-0.5 bg-zinc-950/90 px-3 py-2.5">
          <span
            className={`text-[10px] uppercase tracking-wider ${
              z.accent ? "text-cyan-400" : "text-zinc-500"
            }`}
          >
            {z.label}
          </span>
          <span
            data-clock-tz={z.tz}
            className={`text-sm tabular-nums ${
              z.accent ? "font-semibold text-zinc-100" : "text-zinc-300"
            }`}
          >
            --:--:--
          </span>
        </div>
      ))}
    </div>
  );
}
