"use client";

import { scaleLinear, scaleTime } from "d3-scale";
import { area as d3area, line as d3line } from "d3-shape";
import { ReactNode, useMemo, useState } from "react";
import type { Num } from "@/lib/types";
import { C, Legend, LegendItem, TipRow, Tooltip, bisect, extent, useSize } from "./core";

export interface PlotLine {
  id: string;
  label: string;
  color: string;
  x: number[];
  y: Num[];
  width?: number;
  dash?: string;
  opacity?: number;
  hideInTooltip?: boolean;
}
export interface PlotBand {
  id: string;
  label: string;
  color: string;
  x: number[];
  lo: Num[];
  hi: Num[];
  opacity?: number;
  legend?: boolean;
}
export interface PlotDots {
  id: string;
  label: string;
  color: string;
  x: number[];
  y: number[];
  r?: number;
  colors?: string[];
  shape?: "circle" | "cross";
  meta?: unknown[];
}
export interface Rule {
  value: number;
  label?: string;
  color: string;
  dash?: boolean;
}
export interface Span {
  from: number;
  to: number;
  label?: string;
  color: string;
  opacity?: number;
}

export interface HoverInfo {
  x: number;
  lines: { line: PlotLine; y: Num; x: number }[];
  bands: { band: PlotBand; lo: Num; hi: Num }[];
  dot?: { series: PlotDots; i: number };
}

interface Props {
  height: number;
  lines?: PlotLine[];
  bands?: PlotBand[];
  dots?: PlotDots[];
  hRules?: Rule[];
  vRules?: Rule[];
  vSpans?: Span[];
  hSpans?: Span[];
  xDomain?: [number, number];
  yDomain?: [number, number];
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  tipFormat?: (v: number) => string;
  xTicks?: number;
  yTicks?: number;
  xLabel?: string;
  time?: boolean;
  hover?: "x" | "nearest" | "none";
  renderTooltip?: (h: HoverInfo) => ReactNode;
  legend?: LegendItem[] | false;
  diagonal?: boolean;
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
  onDotClick?: (s: PlotDots, i: number) => void;
  ariaLabel?: string;
}

export default function Plot(props: Props) {
  const {
    height,
    lines = [],
    bands = [],
    dots = [],
    hRules = [],
    vRules = [],
    vSpans = [],
    hSpans = [],
    xFormat = (v) => String(+v.toFixed(2)),
    yFormat = (v) => String(+v.toFixed(2)),
    tipFormat,
    xTicks = 5,
    yTicks = 4,
    hover = "x",
    legend,
    time = false,
  } = props;
  const { ref, width } = useSize<HTMLDivElement>();
  const [hx, setHx] = useState<{ px: number; py: number } | null>(null);
  const m = { top: 8, right: 12, bottom: 22, left: 42, ...props.margin };
  const w = Math.max(0, width - m.left - m.right);
  const h = Math.max(0, height - m.top - m.bottom);

  const xDomain = useMemo<[number, number]>(() => {
    if (props.xDomain) return props.xDomain;
    return extent([...lines.flatMap((l) => l.x), ...bands.flatMap((b) => b.x), ...dots.flatMap((d) => d.x)], 0);
  }, [props.xDomain, lines, bands, dots]);
  const yDomain = useMemo<[number, number]>(() => {
    if (props.yDomain) return props.yDomain;
    return extent([
      ...lines.flatMap((l) => l.y),
      ...bands.flatMap((b) => [...b.lo, ...b.hi]),
      ...dots.flatMap((d) => d.y),
      ...hRules.map((r) => r.value),
    ]);
  }, [props.yDomain, lines, bands, dots, hRules]);

  const xLin = scaleLinear().domain(xDomain).range([0, w]);
  const xTime = scaleTime()
    .domain([new Date(xDomain[0]), new Date(xDomain[1])])
    .range([0, w]);
  const xs = (v: number) => (time ? xTime(new Date(v)) : xLin(v));
  const xInvert = (px: number) => (time ? +xTime.invert(px) : xLin.invert(px));
  const y = scaleLinear().domain(yDomain).range([h, 0]).nice(yTicks);
  const yt = y.ticks(yTicks);
  const xt: number[] = time ? xTime.ticks(xTicks).map((d) => +d) : xLin.ticks(xTicks);
  const fx = (v: number) => (time ? xFormat(+v) : xFormat(v));
  const tf = tipFormat || yFormat;

  const linePath = (l: PlotLine) =>
    d3line<number>()
      .defined((i) => l.y[i] !== null && Number.isFinite(l.y[i] as number))
      .x((i) => xs(l.x[i]))
      .y((i) => y(l.y[i] as number))(l.x.map((_, i) => i)) || "";
  const bandPath = (b: PlotBand) =>
    d3area<number>()
      .defined((i) => b.lo[i] !== null && b.hi[i] !== null)
      .x((i) => xs(b.x[i]))
      .y0((i) => y(b.lo[i] as number))
      .y1((i) => y(b.hi[i] as number))(b.x.map((_, i) => i)) || "";

  let info: HoverInfo | null = null;
  if (hx && hover !== "none" && w > 0) {
    const xv = xInvert(hx.px);
    if (hover === "nearest") {
      let best: { series: PlotDots; i: number; d: number } | null = null;
      for (const s of dots) {
        for (let i = 0; i < s.x.length; i++) {
          const dx = xs(s.x[i]) - hx.px;
          const dy = y(s.y[i]) - hx.py;
          const d = dx * dx + dy * dy;
          if (d < 26 * 26 && (!best || d < best.d)) best = { series: s, i, d };
        }
      }
      if (best) info = { x: best.series.x[best.i], lines: [], bands: [], dot: { series: best.series, i: best.i } };
    } else {
      info = {
        x: xv,
        lines: lines
          .filter((l) => !l.hideInTooltip && l.x.length)
          .map((l) => {
            const i = bisect(l.x, xv);
            return { line: l, y: i >= 0 ? l.y[i] : null, x: l.x[i] };
          }),
        bands: bands.map((b) => {
          const i = bisect(b.x, xv);
          return { band: b, lo: b.lo[i], hi: b.hi[i] };
        }),
      };
    }
  }

  return (
    <div className="w-full">
      {legend && legend.length ? (
        <div className="mb-1.5">
          <Legend items={legend} />
        </div>
      ) : null}
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={props.ariaLabel}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              setHx({ px: e.clientX - r.left - m.left, py: e.clientY - r.top - m.top });
            }}
            onMouseLeave={() => setHx(null)}
            onClick={() => {
              if (info?.dot && props.onDotClick) props.onDotClick(info.dot.series, info.dot.i);
            }}
            style={{ cursor: info?.dot && props.onDotClick ? "pointer" : undefined }}
          >
            <g transform={`translate(${m.left},${m.top})`}>
              {hSpans.map((s, i) => (
                <rect
                  key={`hs${i}`}
                  x={0}
                  width={w}
                  y={Math.min(y(s.from), y(s.to))}
                  height={Math.abs(y(s.from) - y(s.to))}
                  fill={s.color}
                  opacity={s.opacity ?? 0.08}
                />
              ))}
              {vSpans.map((s, i) => (
                <g key={`vs${i}`}>
                  <rect
                    x={xs(s.from)}
                    width={Math.max(1, xs(s.to) - xs(s.from))}
                    y={0}
                    height={h}
                    fill={s.color}
                    opacity={s.opacity ?? 0.08}
                  />
                  {s.label ? (
                    <text x={xs(s.from) + 4} y={10} fontSize={10} fill={C.ink2}>
                      {s.label}
                    </text>
                  ) : null}
                </g>
              ))}
              {yt.map((t) => (
                <g key={`y${t}`}>
                  <line x1={0} x2={w} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
                  <text x={-6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10} fill={C.muted} className="tnum">
                    {yFormat(t)}
                  </text>
                </g>
              ))}
              <line x1={0} x2={w} y1={h} y2={h} stroke={C.axis} />
              {xt.map((t) => (
                <text
                  key={`x${+t}`}
                  x={xs(+t)}
                  y={h + 14}
                  textAnchor="middle"
                  fontSize={10}
                  fill={C.muted}
                  className="tnum"
                >
                  {fx(+t)}
                </text>
              ))}
              {props.xLabel ? (
                <text x={w} y={h - 5} textAnchor="end" fontSize={10} fill={C.muted}>
                  {props.xLabel}
                </text>
              ) : null}
              {props.diagonal ? (
                <line
                  x1={xs(Math.max(xDomain[0], yDomain[0]))}
                  y1={y(Math.max(xDomain[0], yDomain[0]))}
                  x2={xs(Math.min(xDomain[1], yDomain[1]))}
                  y2={y(Math.min(xDomain[1], yDomain[1]))}
                  stroke={C.ink2}
                  strokeWidth={1}
                  opacity={0.5}
                />
              ) : null}
              {bands.map((b) => (
                <path key={b.id} d={bandPath(b)} fill={b.color} opacity={b.opacity ?? 0.14} />
              ))}
              {hRules.map((r, i) => (
                <g key={`hr${i}`}>
                  <line
                    x1={0}
                    x2={w}
                    y1={y(r.value)}
                    y2={y(r.value)}
                    stroke={r.color}
                    strokeWidth={1.25}
                    strokeDasharray={r.dash ? "4 3" : undefined}
                  />
                  {r.label ? (
                    <text x={w - 2} y={y(r.value) - 4} textAnchor="end" fontSize={10} fill={C.ink2}>
                      {r.label}
                    </text>
                  ) : null}
                </g>
              ))}
              {vRules.map((r, i) => (
                <g key={`vr${i}`}>
                  <line
                    x1={xs(r.value)}
                    x2={xs(r.value)}
                    y1={0}
                    y2={h}
                    stroke={r.color}
                    strokeWidth={1.25}
                    strokeDasharray={r.dash ? "4 3" : undefined}
                  />
                  {r.label ? (
                    <text x={xs(r.value) + 4} y={22} fontSize={10} fill={C.ink2}>
                      {r.label}
                    </text>
                  ) : null}
                </g>
              ))}
              {lines.map((l) => (
                <path
                  key={l.id}
                  d={linePath(l)}
                  fill="none"
                  stroke={l.color}
                  strokeWidth={l.width ?? 2}
                  strokeDasharray={l.dash}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={l.opacity ?? 1}
                />
              ))}
              {dots.map((s) =>
                s.x.map((xv, i) =>
                  s.shape === "cross" ? (
                    <g key={`${s.id}${i}`} transform={`translate(${xs(xv)},${y(s.y[i])})`}>
                      <path d="M-3.5,-3.5L3.5,3.5M-3.5,3.5L3.5,-3.5" stroke={s.colors?.[i] || s.color} strokeWidth={2} />
                    </g>
                  ) : (
                    <circle
                      key={`${s.id}${i}`}
                      cx={xs(xv)}
                      cy={y(s.y[i])}
                      r={s.r ?? 3.5}
                      fill={s.colors?.[i] || s.color}
                      stroke={C.surface}
                      strokeWidth={1.5}
                    />
                  ),
                ),
              )}
              {info && hover === "x" ? (
                <line x1={xs(info.x)} x2={xs(info.x)} y1={0} y2={h} stroke={C.ink2} strokeWidth={1} opacity={0.5} />
              ) : null}
              {info && hover === "x"
                ? info.lines
                    .filter((r) => r.y !== null && r.y !== undefined)
                    .map((r) => (
                      <circle
                        key={`hl${r.line.id}`}
                        cx={xs(r.x)}
                        cy={y(r.y as number)}
                        r={4}
                        fill={r.line.color}
                        stroke={C.surface}
                        strokeWidth={2}
                      />
                    ))
                : null}
              {info?.dot ? (
                <circle
                  cx={xs(info.dot.series.x[info.dot.i])}
                  cy={y(info.dot.series.y[info.dot.i])}
                  r={7}
                  fill="none"
                  stroke={C.ink}
                  strokeWidth={1.5}
                />
              ) : null}
            </g>
          </svg>
        )}
        {info && hx && width > 0 ? (
          <Tooltip x={hx.px + m.left} y={hx.py + m.top} width={width}>
            {props.renderTooltip ? (
              props.renderTooltip(info)
            ) : (
              <>
                <div className="mb-1 text-[10px] text-[var(--color-muted)]">{fx(info.x)}</div>
                {info.lines.map((r) => (
                  <TipRow
                    key={r.line.id}
                    color={r.line.color}
                    dash={!!r.line.dash}
                    label={r.line.label}
                    value={r.y === null || r.y === undefined ? "—" : tf(r.y)}
                  />
                ))}
                {info.bands
                  .filter((b) => b.lo !== null && b.hi !== null)
                  .map((b) => (
                    <TipRow
                      key={b.band.id}
                      color={b.band.color}
                      label={b.band.label}
                      value={`${tf(b.lo as number)} – ${tf(b.hi as number)}`}
                    />
                  ))}
              </>
            )}
          </Tooltip>
        ) : null}
      </div>
    </div>
  );
}
