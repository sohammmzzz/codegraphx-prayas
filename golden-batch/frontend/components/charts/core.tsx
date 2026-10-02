"use client";

import { ReactNode, useEffect, useRef, useState } from "react";

export const C = {
  grid: "#232c40",
  axis: "#2f3a52",
  muted: "#7d879c",
  ink: "#f3f5f9",
  ink2: "#b7bfd0",
  surface: "#121826",
  gold: "#d4a72c",
  blue: "#3987e5",
  good: "#0ca30c",
  warning: "#fab219",
  serious: "#ec835a",
  critical: "#d03b3b",
};

/** Width of a container, tracked with ResizeObserver (charts are fluid, height is fixed). */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

export function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const left = x > width * 0.6 ? undefined : x + 14;
  const right = x > width * 0.6 ? width - x + 14 : undefined;
  return (
    <div
      className="pointer-events-none absolute z-20 min-w-[140px] rounded-lg border border-[var(--color-axis)] bg-[#0d1322]/95 px-2.5 py-2 text-[11px] shadow-xl backdrop-blur"
      style={{ left, right, top: Math.max(0, y - 10) }}
    >
      {children}
    </div>
  );
}

/** Tooltip row: value leads (strong), series label follows; keyed with a short line in the series colour. */
export function TipRow({ color, label, value, dash }: { color?: string; label: string; value: string; dash?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-[1px]">
      {color ? (
        <svg width="14" height="6" className="shrink-0">
          <line x1="0" y1="3" x2="14" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash ? "3 2" : undefined} />
        </svg>
      ) : null}
      <span className="tnum font-semibold text-[var(--color-ink)]">{value}</span>
      <span className="text-[var(--color-muted)]">{label}</span>
    </div>
  );
}

export interface LegendItem {
  label: string;
  color: string;
  kind?: "line" | "band" | "dash" | "dot" | "rect";
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--color-ink-2)]">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <svg width="16" height="10">
            {it.kind === "band" ? (
              <rect x="0" y="1" width="16" height="8" rx="2" fill={it.color} opacity="0.35" />
            ) : it.kind === "dot" ? (
              <circle cx="8" cy="5" r="4" fill={it.color} />
            ) : it.kind === "rect" ? (
              <rect x="2" y="1" width="12" height="8" rx="2" fill={it.color} />
            ) : (
              <line
                x1="0"
                y1="5"
                x2="16"
                y2="5"
                stroke={it.color}
                strokeWidth="2"
                strokeDasharray={it.kind === "dash" ? "4 3" : undefined}
              />
            )}
          </svg>
          {it.label}
        </span>
      ))}
    </div>
  );
}

export function niceStep(span: number, target: number) {
  const raw = span / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n >= 5 ? 10 : n >= 2 ? 5 : n >= 1 ? 2 : 1) * mag;
}

export function extent(values: (number | null | undefined)[], pad = 0.08): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  if (lo === hi) {
    const d = Math.abs(lo) * 0.05 || 1;
    return [lo - d, hi + d];
  }
  // sensor noise around zero (e.g. -0.4 rpm at start-up) should not drag the axis negative
  if (lo < 0 && hi > 0 && -lo < 0.02 * (hi - lo)) lo = 0;
  const d = (hi - lo) * pad;
  // non-negative data never gets a negative axis
  return [lo >= 0 ? Math.max(0, lo - d) : lo - d, hi + d];
}

export function bisect(xs: number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(xs[lo - 1] - x) < Math.abs(xs[lo] - x)) return lo - 1;
  return lo;
}
