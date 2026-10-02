"use client";

import { scaleLinear } from "d3-scale";
import { useState } from "react";
import type { QualityAttr, VarWindow } from "@/lib/types";
import { fmt } from "@/lib/format";
import { C, Tooltip, useSize } from "./core";

// ------------------------------------------------------------------------------------
// Golden Batch Index gauge (semi-circular meter, gold when in the golden class)
// ------------------------------------------------------------------------------------
export function Gauge({
  value,
  threshold,
  label,
  sub,
  size = 170,
  ghost,
}: {
  value: number | null;
  threshold: number;
  label: string;
  sub?: string;
  size?: number;
  ghost?: number | null;
}) {
  const r = size / 2 - 12;
  const cx = size / 2;
  const cy = size / 2 + 4;
  const ang = (v: number) => Math.PI * (1 - Math.max(0, Math.min(100, v)) / 100);
  const pt = (v: number, rr = r) => [cx + rr * Math.cos(ang(v)), cy - rr * Math.sin(ang(v))];
  const arc = (v0: number, v1: number) => {
    const [x0, y0] = pt(v0);
    const [x1, y1] = pt(v1);
    return `M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}`;
  };
  const v = value ?? 0;
  const tone = value === null ? C.axis : v <= 0 ? C.critical : v >= threshold ? C.gold : C.blue;
  const [tx0, ty0] = pt(threshold, r - 9);
  const [tx1, ty1] = pt(threshold, r + 9);
  return (
    <div className="flex flex-col items-center">
      <svg width={size} height={size / 2 + 22} role="img" aria-label={`${label} ${fmt(value, 1)}`}>
        <path d={arc(0, 100)} stroke="#1f2940" strokeWidth={12} fill="none" strokeLinecap="round" />
        <path d={arc(threshold, 100)} stroke="rgba(212,167,44,0.22)" strokeWidth={12} fill="none" />
        {ghost !== undefined && ghost !== null && ghost > v ? (
          <path d={arc(Math.max(0.01, v), ghost)} stroke={C.gold} strokeOpacity={0.35} strokeWidth={12} fill="none" />
        ) : null}
        {value !== null && v > 0 ? (
          <path d={arc(0, v)} stroke={tone} strokeWidth={12} fill="none" strokeLinecap="round" />
        ) : null}
        <line x1={tx0} y1={ty0} x2={tx1} y2={ty1} stroke={C.gold} strokeWidth={2} />
        <text x={cx} y={cy - 14} textAnchor="middle" fontSize={size / 5.2} fontWeight={700} fill={C.ink}>
          {value === null ? "—" : fmt(value, 1)}
        </text>
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize={10.5} fill={C.muted}>
          {label}
        </text>
        <text x={12} y={cy + 16} fontSize={9} fill={C.muted}>
          0
        </text>
        <text x={size - 12} y={cy + 16} fontSize={9} fill={C.muted} textAnchor="end">
          100
        </text>
      </svg>
      {sub ? <div className="-mt-1 text-[11px] text-[var(--color-muted)]">{sub}</div> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------
// Bullet: one CQA against its spec — predicted value with 95% interval, target, alternatives
// ------------------------------------------------------------------------------------
export function Bullet({
  q,
  value,
  lo,
  hi,
  alt,
  measured,
  height = 26,
}: {
  q: QualityAttr;
  value: number | null;
  lo?: number;
  hi?: number;
  alt?: number | null;
  measured?: number | null;
  height?: number;
}) {
  const { ref, width } = useSize<HTMLDivElement>();
  const [hover, setHover] = useState(false);
  const pts = [q.lsl, q.usl, q.target, value, lo, hi, alt, measured].filter(
    (v): v is number => v !== null && v !== undefined && Number.isFinite(v),
  );
  let d0 = Math.min(...pts);
  let d1 = Math.max(...pts);
  const span = d1 - d0 || Math.abs(q.target) * 0.1 || 1;
  if (q.lsl !== null && q.usl === null) d1 = Math.max(d1, q.target + span * 0.25);
  if (q.usl !== null && q.lsl === null) d0 = Math.min(d0, Math.max(0, q.target - span * 0.4));
  d0 -= span * 0.08;
  d1 += span * 0.08;
  const x = scaleLinear().domain([d0, d1]).range([4, Math.max(10, width - 4)]);
  const mid = height / 2;
  const inSpec = value !== null && (q.lsl === null || value >= q.lsl) && (q.usl === null || value <= q.usl);
  return (
    <div ref={ref} className="relative w-full" style={{ height }} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {width > 0 && (
        <svg width={width} height={height}>
          <rect x={x(d0)} y={mid - 5} width={x(d1) - x(d0)} height={10} rx={3} fill="#1f2940" />
          <rect
            x={x(q.lsl ?? d0)}
            y={mid - 5}
            width={Math.max(0, x(q.usl ?? d1) - x(q.lsl ?? d0))}
            height={10}
            rx={3}
            fill="rgba(12,163,12,0.16)"
          />
          {q.lsl !== null ? <line x1={x(q.lsl)} x2={x(q.lsl)} y1={mid - 8} y2={mid + 8} stroke={C.critical} strokeWidth={1.5} /> : null}
          {q.usl !== null ? <line x1={x(q.usl)} x2={x(q.usl)} y1={mid - 8} y2={mid + 8} stroke={C.critical} strokeWidth={1.5} /> : null}
          <line x1={x(q.target)} x2={x(q.target)} y1={mid - 7} y2={mid + 7} stroke={C.ink} strokeWidth={1.5} opacity={0.75} />
          {lo !== undefined && hi !== undefined && value !== null ? (
            <line x1={x(lo)} x2={x(hi)} y1={mid} y2={mid} stroke={C.blue} strokeWidth={2} opacity={0.6} />
          ) : null}
          {alt !== undefined && alt !== null ? (
            <path
              d={`M${x(alt)},${mid - 6} L${x(alt) + 6},${mid} L${x(alt)},${mid + 6} L${x(alt) - 6},${mid} Z`}
              fill={C.gold}
              stroke={C.surface}
              strokeWidth={1.5}
            />
          ) : null}
          {value !== null ? (
            <circle cx={x(value)} cy={mid} r={5} fill={inSpec ? C.blue : C.critical} stroke={C.surface} strokeWidth={2} />
          ) : null}
          {measured !== undefined && measured !== null ? (
            <rect x={x(measured) - 4.5} y={mid - 4.5} width={9} height={9} fill={C.ink} stroke={C.surface} strokeWidth={1.5} />
          ) : null}
        </svg>
      )}
      {hover && width > 0 ? (
        <Tooltip x={value !== null ? x(value) : width / 2} y={height} width={width}>
          <div className="mb-1 font-semibold text-[var(--color-ink)]">{q.label}</div>
          {value !== null ? <div className="tnum">Predicted {fmt(value, q.decimals)} {q.unit}</div> : null}
          {lo !== undefined && hi !== undefined ? (
            <div className="tnum text-[var(--color-muted)]">
              95% interval {fmt(lo, q.decimals)} – {fmt(hi, q.decimals)}
            </div>
          ) : null}
          {alt !== undefined && alt !== null ? <div className="tnum text-[var(--color-gold-2)]">With AI tweaks {fmt(alt, q.decimals)}</div> : null}
          {measured !== undefined && measured !== null ? <div className="tnum">Measured {fmt(measured, q.decimals)}</div> : null}
          <div className="tnum text-[var(--color-muted)]">
            Target {q.target} · spec {q.lsl ?? "—"} … {q.usl ?? "—"}
          </div>
        </Tooltip>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------
// Sparkline
// ------------------------------------------------------------------------------------
export function Sparkline({ values, color = C.blue, width = 90, height = 24 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return <svg width={width} height={height} />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = (i: number) => (i / (values.length - 1)) * (width - 4) + 2;
  const y = (v: number) => height - 3 - ((v - lo) / (hi - lo || 1)) * (height - 6);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("");
  return (
    <svg width={width} height={height}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.5} fill={color} />
    </svg>
  );
}

// ------------------------------------------------------------------------------------
// Golden window row (fingerprint): whole-history P5–P95 vs golden P5–P95
// ------------------------------------------------------------------------------------
export function RangeRow({ w, decimals = 2, recommended }: { w: VarWindow; decimals?: number; recommended?: number | null }) {
  const { ref, width } = useSize<HTMLDivElement>();
  const [hover, setHover] = useState(false);
  const vals = [w.min, w.max, w.nominal, w.spec?.[0], w.spec?.[1], recommended].filter(
    (v): v is number => v !== null && v !== undefined && Number.isFinite(v),
  );
  const d0 = Math.min(...vals);
  const d1 = Math.max(...vals);
  const pad = (d1 - d0) * 0.04 || 1;
  const x = scaleLinear().domain([d0 - pad, d1 + pad]).range([2, Math.max(10, width - 2)]);
  const H = 22;
  return (
    <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1.8fr)_auto] items-center gap-2 py-1">
      <div className="truncate text-[11px] text-[var(--color-ink-2)]" title={w.label}>
        {w.label}
      </div>
      <div ref={ref} className="relative" style={{ height: H }} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        {width > 0 && (
          <svg width={width} height={H}>
            <line x1={x(w.min)} x2={x(w.max)} y1={H / 2} y2={H / 2} stroke={C.axis} strokeWidth={1} />
            <rect x={x(w.all.p05)} width={Math.max(2, x(w.all.p95) - x(w.all.p05))} y={H / 2 - 4} height={8} rx={3} fill="#3a4560" />
            <rect
              x={x(w.golden.p05)}
              width={Math.max(2, x(w.golden.p95) - x(w.golden.p05))}
              y={H / 2 - 4}
              height={8}
              rx={3}
              fill={C.gold}
              opacity={0.85}
            />
            <line x1={x(w.golden.p50)} x2={x(w.golden.p50)} y1={H / 2 - 7} y2={H / 2 + 7} stroke={C.ink} strokeWidth={2} />
            {w.spec?.[0] !== null && w.spec?.[0] !== undefined ? (
              <line x1={x(w.spec[0])} x2={x(w.spec[0])} y1={2} y2={H - 2} stroke={C.critical} strokeWidth={1.25} />
            ) : null}
            {w.spec?.[1] !== null && w.spec?.[1] !== undefined ? (
              <line x1={x(w.spec[1])} x2={x(w.spec[1])} y1={2} y2={H - 2} stroke={C.critical} strokeWidth={1.25} />
            ) : null}
            {w.nominal !== undefined ? (
              <path d={`M${x(w.nominal) - 4},${H - 1} L${x(w.nominal) + 4},${H - 1} L${x(w.nominal)},${H - 7} Z`} fill={C.blue} />
            ) : null}
            {recommended !== undefined && recommended !== null ? (
              <path d={`M${x(recommended) - 4},1 L${x(recommended) + 4},1 L${x(recommended)},7 Z`} fill={C.gold} />
            ) : null}
          </svg>
        )}
        {hover && width > 0 ? (
          <Tooltip x={x(w.golden.p50)} y={H} width={width}>
            <div className="mb-1 font-semibold text-[var(--color-ink)]">
              {w.label} <span className="font-normal text-[var(--color-muted)]">{w.unit}</span>
            </div>
            <div className="tnum">
              Golden P5–P95 <b>{fmt(w.golden.p05, decimals)} – {fmt(w.golden.p95, decimals)}</b>
            </div>
            <div className="tnum">Golden median <b>{fmt(w.golden.p50, decimals)}</b></div>
            <div className="tnum text-[var(--color-muted)]">
              All batches {fmt(w.all.p05, decimals)} – {fmt(w.all.p95, decimals)}
            </div>
            {w.nominal !== undefined ? <div className="tnum text-[var(--color-muted)]">MBR setpoint {fmt(w.nominal, decimals)}</div> : null}
            <div className="tnum text-[var(--color-muted)]">KS separation {fmt(w.ks, 2)}</div>
          </Tooltip>
        ) : null}
      </div>
      <div className="tnum w-[84px] text-right text-[10.5px] text-[var(--color-ink)]">
        {fmt(w.golden.p05, decimals)}–{fmt(w.golden.p95, decimals)}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------
// Horizontal bar list (value at the tip)
// ------------------------------------------------------------------------------------
export function BarList({
  rows,
  format = (v) => fmt(v, 2),
  max,
}: {
  rows: { key: string; label: string; value: number; color: string; note?: string }[];
  format?: (v: number) => string;
  max?: number;
}) {
  const { ref, width } = useSize<HTMLDivElement>();
  const top = max ?? Math.max(...rows.map((r) => r.value), 1e-9);
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div ref={ref} className="w-full space-y-1.5">
      {rows.map((r) => {
        const bw = Math.max(2, ((width - 210) * r.value) / top);
        return (
          <div
            key={r.key}
            className="flex items-center gap-2"
            onMouseEnter={() => setHover(r.key)}
            onMouseLeave={() => setHover(null)}
          >
            <div className="w-[150px] shrink-0 truncate text-[11.5px] text-[var(--color-ink-2)]" title={r.label}>
              {r.label}
            </div>
            <svg width={Math.max(0, width - 160)} height={16}>
              <rect x={0} y={3} width={bw} height={10} rx={3} fill={r.color} opacity={hover && hover !== r.key ? 0.45 : 1} />
              <text x={bw + 6} y={12} fontSize={10.5} fill={C.ink2} className="tnum">
                {format(r.value)}
                {r.note ? `  ${r.note}` : ""}
              </text>
            </svg>
          </div>
        );
      })}
    </div>
  );
}
