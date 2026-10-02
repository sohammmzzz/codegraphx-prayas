"use client";

import type { Band, Num } from "@/lib/types";
import { fmt } from "@/lib/format";
import { LegendItem } from "./core";
import Plot, { PlotBand, PlotLine } from "./Plot";

const GRID = Array.from({ length: 101 }, (_, i) => i);
const GOLD = "#d4a72c";

export interface TrajSeries {
  id: string;
  label: string;
  color: string;
  x: number[]; // % of phase (0..100)
  y: Num[];
}

interface Props {
  title: string;
  unit: string;
  decimals?: number;
  height?: number;
  band?: Band | null;
  expected?: Num[] | null;
  series: TrajSeries[];
  showLegend?: boolean;
  latest?: Num;
  alarm?: boolean;
}

/** IIoT signal on the phase-maturity axis against the golden envelope (and, live, the
 *  recipe-adaptive expected trajectory). */
export default function TrajectoryChart({
  title,
  unit,
  decimals = 1,
  height = 150,
  band,
  expected,
  series,
  showLegend = false,
  latest,
  alarm,
}: Props) {
  const bands: PlotBand[] = [];
  const lines: PlotLine[] = [];
  if (band) {
    bands.push({ id: "g95", label: "Golden P5–P95", color: GOLD, x: GRID, lo: band.p05, hi: band.p95, opacity: 0.12 });
    bands.push({ id: "g75", label: "Golden P25–P75", color: GOLD, x: GRID, lo: band.p25, hi: band.p75, opacity: 0.2 });
    lines.push({ id: "gmed", label: "Golden median", color: GOLD, x: GRID, y: band.p50, width: 1.5, opacity: 0.9 });
  }
  if (expected) {
    lines.push({ id: "exp", label: "Expected for recipe", color: "#b7bfd0", x: GRID, y: expected, width: 1.5, dash: "5 4" });
  }
  series.forEach((s) => lines.push({ id: s.id, label: s.label, color: s.color, x: s.x, y: s.y, width: 2 }));
  const legend: LegendItem[] = [
    ...series.map((s) => ({ label: s.label, color: s.color, kind: "line" as const })),
    ...(band
      ? [
          { label: "Golden envelope", color: GOLD, kind: "band" as const },
          { label: "Golden median", color: GOLD, kind: "line" as const },
        ]
      : []),
    ...(expected ? [{ label: "Expected for recipe", color: "#b7bfd0", kind: "dash" as const }] : []),
  ];
  const f = (v: number) => fmt(v, decimals);
  return (
    <div className={`rounded-xl border p-2.5 ${alarm ? "border-[var(--color-warning)]/60" : "border-[var(--color-line)]"} bg-[var(--color-surface)]`}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <div className="truncate text-[11.5px] font-semibold text-[var(--color-ink-2)]">
          {title} <span className="font-normal text-[var(--color-muted)]">{unit}</span>
        </div>
        {latest !== undefined ? (
          <div className="tnum text-sm font-semibold text-[var(--color-ink)]">{latest === null ? "—" : f(latest)}</div>
        ) : null}
      </div>
      <Plot
        height={height}
        lines={lines}
        bands={bands}
        xDomain={[0, 100]}
        xFormat={(v) => `${v}%`}
        yFormat={(v) => fmt(v, Math.max(0, decimals - 1))}
        tipFormat={f}
        xTicks={4}
        yTicks={4}
        legend={showLegend ? legend : false}
        margin={{ left: 38, right: 16 }}
      />
    </div>
  );
}
