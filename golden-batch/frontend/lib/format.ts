import type { Meta, Num, Parameter, QualityAttr } from "./types";

export function fmt(v: Num | undefined, d = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function pct(v: Num | undefined, d = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(d)}%`;
}

export function signed(v: number, d = 1): string {
  const s = v.toFixed(d);
  return v > 0 ? `+${s}` : s;
}

export function compact(v: number): string {
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
}

export function clock(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function minutes(m: number | null | undefined): string {
  if (m === null || m === undefined || !Number.isFinite(m)) return "—";
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  return h > 0 ? `${h}h ${String(mm).padStart(2, "0")}m` : `${mm} min`;
}

export function inSpec(q: QualityAttr, v: number): boolean {
  return (q.lsl === null || v >= q.lsl) && (q.usl === null || v <= q.usl);
}

export function specText(q: QualityAttr): string {
  if (q.lsl !== null && q.usl !== null) return `${q.lsl}–${q.usl}`;
  if (q.lsl !== null) return `≥ ${q.lsl}`;
  if (q.usl !== null) return `≤ ${q.usl}`;
  return "—";
}

export function paramMap(meta: Meta | null): Record<string, Parameter> {
  const m: Record<string, Parameter> = {};
  meta?.parameters.forEach((p) => (m[p.key] = p));
  return m;
}

export function cqaMap(meta: Meta | null): Record<string, QualityAttr> {
  const m: Record<string, QualityAttr> = {};
  meta?.cqas.forEach((q) => (m[q.key] = q));
  meta?.kpis.forEach((q) => (m[q.key] = q));
  return m;
}

export function gbiTone(gbi: number, threshold: number): string {
  if (gbi <= 0) return "var(--color-critical)";
  if (gbi >= threshold) return "var(--color-gold)";
  return "var(--color-s1)";
}

export const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];
export const LOT_COLORS: Record<string, string> = { A: SERIES[0], B: SERIES[1], C: SERIES[2] };
export const GOLD = "#d4a72c";
