"use client";

import { scaleLinear } from "d3-scale";
import { useState } from "react";
import type { CqaStat } from "@/lib/types";
import { fmt } from "@/lib/format";
import { C, Legend, Tooltip, useSize } from "./core";

/** Distribution of one CQA over all batches; golden subset highlighted, spec limits drawn. */
export default function Histogram({ s, decimals = 2, height = 120 }: { s: CqaStat; decimals?: number; height?: number }) {
  const { ref, width } = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const m = { top: 6, right: 8, bottom: 20, left: 30 };
  const w = Math.max(0, width - m.left - m.right);
  const h = height - m.top - m.bottom;
  const { edges, all, golden, rejected } = s.hist;
  const x = scaleLinear().domain([edges[0], edges[edges.length - 1]]).range([0, w]);
  const y = scaleLinear().domain([0, Math.max(...all, 1)]).range([h, 0]).nice(3);
  const bw = w / all.length;
  return (
    <div>
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} onMouseLeave={() => setHover(null)}>
            <g transform={`translate(${m.left},${m.top})`}>
              {y.ticks(3).map((t) => (
                <g key={t}>
                  <line x1={0} x2={w} y1={y(t)} y2={y(t)} stroke={C.grid} />
                  <text x={-5} y={y(t)} dy="0.32em" fontSize={9.5} textAnchor="end" fill={C.muted} className="tnum">
                    {t}
                  </text>
                </g>
              ))}
              {all.map((c, i) => {
                // stacked: rejected (bottom) | golden | other released
                const segs: [number, string][] = [
                  [rejected[i], C.critical],
                  [golden[i], C.gold],
                  [c - rejected[i] - golden[i], "#3a4560"],
                ];
                let acc = 0;
                return (
                  <g key={i} onMouseEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.6}>
                    <rect x={i * bw} y={0} width={bw} height={h} fill="transparent" />
                    {segs.map(([n, col], k) => {
                      if (n <= 0) return null;
                      const y0 = y(acc);
                      acc += n;
                      const y1 = y(acc);
                      return (
                        <rect
                          key={k}
                          x={i * bw + 1}
                          y={y1 + (k > 0 ? 1 : 0)}
                          width={Math.max(1, bw - 2)}
                          height={Math.max(0.5, y0 - y1 - (k > 0 ? 1 : 0))}
                          rx={1.5}
                          fill={col}
                        />
                      );
                    })}
                  </g>
                );
              })}
              {s.lsl !== null ? <line x1={x(s.lsl)} x2={x(s.lsl)} y1={0} y2={h} stroke={C.critical} strokeWidth={1.5} /> : null}
              {s.usl !== null ? <line x1={x(s.usl)} x2={x(s.usl)} y1={0} y2={h} stroke={C.critical} strokeWidth={1.5} /> : null}
              <line x1={x(s.target)} x2={x(s.target)} y1={0} y2={h} stroke={C.ink} strokeWidth={1} opacity={0.6} />
              <line x1={0} x2={w} y1={h} y2={h} stroke={C.axis} />
              {x.ticks(4).map((t) => (
                <text key={t} x={x(t)} y={h + 13} fontSize={9.5} textAnchor="middle" fill={C.muted} className="tnum">
                  {t}
                </text>
              ))}
            </g>
          </svg>
        )}
        {hover !== null && width > 0 ? (
          <Tooltip x={m.left + (hover + 0.5) * bw} y={m.top + 10} width={width}>
            <div className="mb-1 text-[10px] text-[var(--color-muted)]">
              {fmt(edges[hover], decimals)} – {fmt(edges[hover + 1], decimals)} {s.unit}
            </div>
            <div className="tnum">
              <b>{all[hover]}</b> <span className="text-[var(--color-muted)]">batches</span>
            </div>
            <div className="tnum">
              <b>{golden[hover]}</b> <span className="text-[var(--color-muted)]">golden</span>
            </div>
            {rejected[hover] ? (
              <div className="tnum">
                <b>{rejected[hover]}</b> <span className="text-[var(--color-muted)]">rejected</span>
              </div>
            ) : null}
          </Tooltip>
        ) : null}
      </div>
      <Legend
        items={[
          { label: "Released", color: "#3a4560", kind: "rect" },
          { label: "Golden", color: C.gold, kind: "rect" },
          { label: "Rejected", color: C.critical, kind: "rect" },
          { label: "Spec limit", color: C.critical, kind: "line" },
          { label: "Target", color: C.ink2, kind: "line" },
        ]}
      />
    </div>
  );
}
