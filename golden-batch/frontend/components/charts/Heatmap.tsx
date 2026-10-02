"use client";

import { useState } from "react";
import { fmt } from "@/lib/format";
import { Tooltip, useSize } from "./core";

// diverging: blue (negative) <-> neutral <-> red (positive)
const NEG = [57, 135, 229];
const POS = [230, 103, 103];
const MID = [42, 49, 66];

// sequential (magnitude 0..1): one hue, dark (near surface) -> light blue
const SEQ0 = [30, 38, 56];
const SEQ1 = [134, 182, 239];

function color(v: number, mode: "diverging" | "sequential" = "diverging") {
  if (mode === "sequential") {
    const a = Math.max(0, Math.min(1, v));
    const c = SEQ0.map((m, i) => Math.round(m + (SEQ1[i] - m) * a));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
  const t = Math.max(-1, Math.min(1, v));
  const pole = t < 0 ? NEG : POS;
  const a = Math.abs(t);
  const c = MID.map((m, i) => Math.round(m + (pole[i] - m) * a));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export default function Heatmap({
  rows,
  cols,
  values,
  rowLabel,
  colLabel,
  mode = "diverging",
  legend = "Spearman rank correlation",
}: {
  rows: string[];
  cols: string[];
  values: number[][];
  rowLabel: (k: string) => string;
  colLabel: (k: string) => string;
  mode?: "diverging" | "sequential";
  legend?: string;
}) {
  const { ref, width } = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<[number, number] | null>(null);
  const left = 160;
  const top = 74;
  const cw = Math.max(18, (width - left - 4) / cols.length);
  const ch = 18;
  const height = top + rows.length * (ch + 2) + 4;
  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} onMouseLeave={() => setHover(null)}>
            {cols.map((c, j) => (
              <text
                key={c}
                transform={`translate(${left + j * cw + cw / 2},${top - 6}) rotate(-50)`}
                fontSize={10}
                fill="#b7bfd0"
              >
                {colLabel(c)}
              </text>
            ))}
            {rows.map((r, i) => (
              <g key={r}>
                <text x={left - 8} y={top + i * (ch + 2) + ch / 2} dy="0.32em" textAnchor="end" fontSize={10.5} fill="#b7bfd0">
                  {rowLabel(r)}
                </text>
                {cols.map((c, j) => (
                  <rect
                    key={c}
                    x={left + j * cw + 1}
                    y={top + i * (ch + 2)}
                    width={cw - 2}
                    height={ch}
                    rx={3}
                    fill={color(values[i][j], mode)}
                    stroke={hover && hover[0] === i && hover[1] === j ? "#f3f5f9" : "none"}
                    strokeWidth={1.5}
                    onMouseEnter={() => setHover([i, j])}
                  />
                ))}
              </g>
            ))}
          </svg>
        )}
        {hover && width > 0 ? (
          <Tooltip x={left + hover[1] * cw + cw / 2} y={top + hover[0] * (ch + 2) + ch} width={width}>
            <div className="tnum text-sm font-semibold">
              {mode === "diverging" ? "ρ = " : ""}
              {fmt(values[hover[0]][hover[1]], 2)}
            </div>
            <div className="text-[var(--color-muted)]">
              {rowLabel(rows[hover[0]])} × {colLabel(cols[hover[1]])}
            </div>
          </Tooltip>
        ) : null}
      </div>
      <div className="mt-2 flex items-center gap-2 text-[10.5px] text-[var(--color-muted)]">
        <span>{mode === "diverging" ? "−1" : "0"}</span>
        <div
          className="h-2 w-40 rounded"
          style={{
            background:
              mode === "diverging"
                ? `linear-gradient(90deg, ${color(-1)}, ${color(0)}, ${color(1)})`
                : `linear-gradient(90deg, ${color(0, mode)}, ${color(1, mode)})`,
          }}
        />
        <span>{mode === "diverging" ? "+1" : "max"}</span>
        <span className="ml-2">{legend}</span>
      </div>
    </div>
  );
}
