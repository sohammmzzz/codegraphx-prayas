"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Crown } from "lucide-react";
import { useApi } from "@/lib/api";
import type { Analysis, BatchRow, BatchTrajectories, Envelopes, Meta, VarWindow } from "@/lib/types";
import { GOLD, LOT_COLORS, SERIES, fmt, pct, signed } from "@/lib/format";
import { ErrorBox, Loading, PageHeader, Section, Seg, Stat } from "@/components/ui/Bits";
import Plot from "@/components/charts/Plot";
import { BarList, RangeRow } from "@/components/charts/Small";
import { Legend, TipRow } from "@/components/charts/core";
import Histogram from "@/components/charts/Histogram";
import Heatmap from "@/components/charts/Heatmap";
import TrajectoryChart, { TrajSeries } from "@/components/charts/Trajectory";

function labelOf(meta: Meta, key: string): string {
  const all = [...meta.parameters, ...meta.materials, ...meta.environment, ...meta.cqas, ...meta.kpis, ...meta.sublot_ipc];
  const f = all.find((x) => x.key === key);
  if (f) return f.label;
  if (key === "gbi") return "Golden Batch Index";
  return key;
}

function decimalsOf(meta: Meta, key: string): number {
  const all = [...meta.parameters, ...meta.materials, ...meta.environment, ...meta.cqas, ...meta.kpis, ...meta.sublot_ipc];
  return (all.find((x) => x.key === key) as { decimals?: number } | undefined)?.decimals ?? 2;
}

export default function AnalysisPage() {
  const router = useRouter();
  const { data: a, error } = useApi<Analysis>("/api/analysis");
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: list } = useApi<{ total: number; rows: BatchRow[] }>("/api/batches?limit=5000&sort=date&order=asc");
  const { data: env } = useApi<Envelopes>("/api/envelopes");

  if (error) return <ErrorBox error={error} />;
  if (!a || !meta) return <Loading label="Loading golden batch analysis…" />;
  const s = a.summary;
  const bt = a.backtest;

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Golden batch analysis"
        sub={
          <>
            {s.n_batches} batches ({s.period[0]} → {s.period[1]}) of {meta.product.name}. A golden batch is right first time on every
            CQA, has no recorded deviation and sits in the top decile of the Golden Batch Index (GBI ≥ {fmt(s.golden_threshold, 1)}).
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Batches analysed" value={s.n_batches} sub={`${s.n_sublots.toLocaleString()} sub-lots · ${s.n_lots} raw-material lots`} />
        <Stat label="Right first time" value={pct(s.rft_rate, 1)} sub={`${s.n_rejected} rejected batches`} />
        <Stat label="Golden batches" value={s.golden_count} tone={GOLD} sub={`GBI ≥ ${fmt(s.golden_threshold, 1)} · ${pct(s.golden_count / s.n_batches, 1)} of history`} />
        <Stat
          label="Reference golden batch"
          value={<Link href={`/batches/${s.reference.batch_no}`} className="text-[20px] hover:underline">{s.reference.batch_no}</Link>}
          sub={`GBI ${fmt(s.reference.gbi, 1)} · ${s.reference.date}`}
          tone={GOLD}
        />
        <Stat label="Median GBI" value={fmt(s.median_gbi_released, 1)} sub={`released batches · golden median ${fmt(s.median_gbi_golden, 1)}`} />
        <Stat
          label="Advisor uplift (backtest)"
          value={signed(bt.advisor.mean_gbi - bt.as_run.mean_gbi, 1)}
          tone="#0ca30c"
          sub={`golden-class rate ${pct(bt.as_run.golden_rate)} → ${pct(bt.advisor.golden_rate)}`}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4">
        <Timeline a={a} rows={list?.rows ?? []} onPick={(bn) => router.push(`/batches/${bn}`)} />
        <Fingerprint a={a} meta={meta} />
        {env ? <GoldenProfiles meta={meta} env={env} a={a} rows={list?.rows ?? []} /> : null}
        <Drivers a={a} meta={meta} />
        <ResponseCurves a={a} meta={meta} />
        <Section title="CQA distributions" sub="All batches vs the golden set, with specification limits — and process capability (Cpk)">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {a.cqa_stats.map((c) => (
              <div key={c.key}>
                <div className="mb-1 flex items-baseline justify-between">
                  <div className="text-[12px] font-semibold text-[var(--color-ink-2)]">
                    {c.label} <span className="font-normal text-[var(--color-muted)]">{c.unit}</span>
                  </div>
                  <div className="tnum text-[11px] text-[var(--color-muted)]">
                    Cpk {fmt(c.cpk, 2)} → <span className="text-[var(--color-gold-2)]">{fmt(c.golden_cpk, 2)}</span>
                  </div>
                </div>
                <Histogram s={c} decimals={decimalsOf(meta, c.key)} />
              </div>
            ))}
          </div>
        </Section>
        <Section title="Correlation map" sub="Spearman rank correlation of batch-level raw materials, setpoints and sub-lot IPC with every quality outcome">
          <Heatmap
            rows={a.correlations.rows}
            cols={a.correlations.cols}
            values={a.correlations.values}
            rowLabel={(k) => labelOf(meta, k)}
            colLabel={(k) => labelOf(meta, k)}
          />
        </Section>
        <Segments a={a} />
      </div>
    </div>
  );
}

function Timeline({ a, rows, onPick }: { a: Analysis; rows: BatchRow[]; onPick: (bn: string) => void }) {
  const pts = useMemo(() => {
    const g = rows.filter((r) => r.golden);
    const ok = rows.filter((r) => !r.golden && r.right_first_time);
    const bad = rows.filter((r) => !r.right_first_time);
    const t = (r: BatchRow) => new Date(r.date).getTime();
    return { g, ok, bad, t };
  }, [rows]);
  const monthly = a.summary.monthly;
  const mx = monthly.map((m) => new Date(m.month + "-15").getTime());
  if (!rows.length) return null;
  return (
    <Section
      title="Golden Batch Index over two years"
      sub="Every dot is a batch (click to open it). Rejected batches score 0. Line = monthly median."
      right={
        <Legend
          items={[
            { label: "Golden", color: GOLD, kind: "dot" },
            { label: "Released", color: "#5b6f96", kind: "dot" },
            { label: "Rejected", color: "#d03b3b", kind: "dot" },
            { label: "Monthly median", color: "#f3f5f9", kind: "line" },
          ]}
        />
      }
    >
      <Plot
        height={260}
        time
        hover="nearest"
        yDomain={[0, 100]}
        xFormat={(v) => new Date(v).toLocaleDateString("en-GB", { month: "short", year: "2-digit" })}
        yFormat={(v) => fmt(v, 0)}
        xTicks={10}
        vSpans={[
          { from: new Date("2025-03-03").getTime(), to: new Date("2025-04-26").getTime(), color: "#9085e9", opacity: 0.12, label: "DoE campaign" },
        ]}
        vRules={[{ value: new Date("2025-12-01").getTime(), color: "#3987e5", label: "MBR v1.1" }]}
        hRules={[{ value: a.summary.golden_threshold, color: GOLD, label: "golden threshold" }]}
        dots={[
          { id: "ok", label: "Released", color: "#5b6f96", x: pts.ok.map(pts.t), y: pts.ok.map((r) => r.gbi), r: 2.8, meta: pts.ok },
          { id: "bad", label: "Rejected", color: "#d03b3b", x: pts.bad.map(pts.t), y: pts.bad.map(() => 1.5), shape: "cross", meta: pts.bad },
          { id: "g", label: "Golden", color: GOLD, x: pts.g.map(pts.t), y: pts.g.map((r) => r.gbi), r: 3.8, meta: pts.g },
        ]}
        lines={[{ id: "med", label: "Monthly median", color: "#f3f5f9", x: mx, y: monthly.map((m) => m.median_gbi), width: 1.5, opacity: 0.8 }]}
        renderTooltip={(h) => {
          if (!h.dot) return null;
          const r = (h.dot.series.meta as BatchRow[])[h.dot.i];
          return (
            <>
              <div className="mb-1 font-semibold">{r.batch_no}</div>
              <TipRow label="GBI" value={fmt(r.gbi, 1)} />
              <TipRow label={r.campaign} value={r.status} />
              {r.oos ? <TipRow label="out of spec" value={String(r.oos)} /> : null}
              <div className="mt-1 text-[10px] text-[var(--color-muted)]">{r.date} · click to open</div>
            </>
          );
        }}
        onDotClick={(s, i) => onPick(((s.meta as BatchRow[])[i]).batch_no)}
        margin={{ left: 34, right: 12, top: 16 }}
      />
    </Section>
  );
}

function FacetCard({ title, sub, groups }: { title: string; sub: string; groups: { name: string; rows: VarWindow[]; decimals?: (k: string) => number }[] }) {
  return (
    <div className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-2)] p-3">
      <div className="text-[13px] font-bold">{title}</div>
      <div className="mb-2 text-[11px] text-[var(--color-muted)]">{sub}</div>
      {groups.map((g) => (
        <div key={g.name} className="mb-2">
          <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">{g.name}</div>
          {g.rows.map((w) => (
            <RangeRow key={w.key} w={w} decimals={g.decimals ? g.decimals(w.key) : 2} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Fingerprint({ a, meta }: { a: Analysis; meta: Meta }) {
  const fp = a.fingerprint;
  const dec = (k: string) => decimalsOf(meta, k);
  return (
    <Section
      title="The golden fingerprint — raw materials · process · quality"
      sub="Per variable: grey bar = all batches P5–P95, gold bar = golden batches P5–P95, white tick = golden median, ▲ = current master-batch-record setpoint, red = specification limit. Hover for numbers."
    >
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
        <FacetCard
          title="1 · Raw materials"
          sub="Critical material attributes of the lots that made golden batches"
          groups={[
            { name: "Stage 1 (per sub-lot)", rows: fp.materials.filter((m) => m.level === "sub-lot"), decimals: dec },
            { name: "Stage 2 (per batch)", rows: fp.materials.filter((m) => m.level === "batch"), decimals: dec },
            { name: "Environment", rows: fp.environment, decimals: dec },
          ]}
        />
        <FacetCard
          title="2 · Production process"
          sub="Critical process parameters (as executed) and in-process controls"
          groups={[
            { name: "Granulation & drying (per sub-lot)", rows: fp.parameters.filter((p) => p.stage === "S1"), decimals: dec },
            { name: "Blending & compression", rows: fp.parameters.filter((p) => p.stage === "S2"), decimals: dec },
            { name: "Sub-lot IPC", rows: fp.ipc.filter((w) => !["drying_time"].includes(w.key)), decimals: dec },
          ]}
        />
        <FacetCard
          title="3 · Quality"
          sub="Critical quality attributes achieved, plus yield and cycle time"
          groups={[
            { name: "Release tests", rows: fp.quality, decimals: dec },
            { name: "Performance", rows: fp.kpis, decimals: (k) => (k === "gbi" ? 1 : 2) },
          ]}
        />
      </div>
      <div className="mt-3 text-[11.5px] text-[var(--color-ink-2)]">
        Strongest separators between golden and other batches (Kolmogorov–Smirnov):{" "}
        {[...fp.materials, ...fp.parameters, ...fp.ipc]
          .sort((x, y) => y.ks - x.ks)
          .slice(0, 5)
          .map((w) => `${w.label} (${fmt(w.ks, 2)})`)
          .join(" · ")}
      </div>
    </Section>
  );
}

function GoldenProfiles({ meta, env, a, rows }: { meta: Meta; env: Envelopes; a: Analysis; rows: BatchRow[] }) {
  const [phase, setPhase] = useState("drying");
  const rejected = rows.filter((r) => !r.right_first_time);
  const [overlay, setOverlay] = useState<string>("");
  const { data: tr } = useApi<BatchTrajectories>(overlay ? `/api/batches/${overlay}/trajectories` : null);
  const pdef = meta.phases.find((p) => p.key === phase)!;
  const isLot = ["granulation", "drying", "milling"].includes(phase);
  const dur = a.phase_durations[phase];
  return (
    <Section
      title="Golden IIoT profiles"
      sub={`Golden envelope of every sensor on the landmark-aligned maturity axis (golden median duration ${fmt(dur.median, 0)} min, P5–P95 ${fmt(dur.p05, 0)}–${fmt(dur.p95, 0)} min). Overlay any batch to compare.`}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <Seg
            value={phase}
            onChange={setPhase}
            options={[
              ["granulation", "Granulation"],
              ["drying", "Drying"],
              ["milling", "Milling"],
              ["blending", "Blending"],
              ["compression", "Compression"],
            ]}
          />
          <select className="input" value={overlay} onChange={(e) => setOverlay(e.target.value)} aria-label="Overlay batch">
            <option value="">No overlay</option>
            <option value={a.golden.reference.batch_no}>Reference golden · {a.golden.reference.batch_no}</option>
            {rejected.slice(-12).map((r) => (
              <option key={r.batch_no} value={r.batch_no}>
                Rejected · {r.batch_no} ({r.oos})
              </option>
            ))}
          </select>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {pdef.signals.map((sg) => {
          const series: TrajSeries[] = [];
          if (tr) {
            if (isLot) {
              for (const lot of meta.sublots) {
                const al = tr.sublots[lot]?.[phase]?.aligned[sg.key];
                if (al) series.push({ id: lot, label: `${overlay} · ${lot}`, color: LOT_COLORS[lot], x: tr.grid.map((g) => g * 100), y: al });
              }
            } else {
              const al = tr.batch[phase]?.aligned[sg.key];
              if (al) series.push({ id: "b", label: overlay, color: SERIES[0], x: tr.grid.map((g) => g * 100), y: al });
            }
          }
          return (
            <TrajectoryChart key={sg.key} title={sg.label} unit={sg.unit} decimals={sg.decimals} band={env[phase]?.[sg.key]} series={series} height={130} />
          );
        })}
      </div>
      <div className="mt-2">
        <Legend
          items={[
            { label: "Golden P5–P95", color: GOLD, kind: "band" },
            { label: "Golden median", color: GOLD, kind: "line" },
            ...(tr ? (isLot ? meta.sublots.map((l) => ({ label: `Sub-lot ${l}`, color: LOT_COLORS[l], kind: "line" as const })) : [{ label: overlay, color: SERIES[0], kind: "line" as const }]) : []),
          ]}
        />
      </div>
    </Section>
  );
}

const GROUP_COLOR: Record<string, string> = { material: SERIES[1], environment: SERIES[3], S1: SERIES[0], S2: SERIES[6] };

function Drivers({ a, meta }: { a: Analysis; meta: Meta }) {
  const top = a.drivers.slice(0, 16);
  const cqaKeys = meta.cqas.map((q) => q.key);
  return (
    <Section
      title="What drives the Golden Batch Index"
      sub="Permutation sensitivity of the trained model: mean change in predicted GBI when one input is shuffled across batches (left) and which CQAs it moves (right, normalised)."
      right={
        <Legend
          items={[
            { label: "Raw material", color: GROUP_COLOR.material, kind: "rect" },
            { label: "Environment", color: GROUP_COLOR.environment, kind: "rect" },
            { label: "Stage-1 parameter", color: GROUP_COLOR.S1, kind: "rect" },
            { label: "Stage-2 parameter", color: GROUP_COLOR.S2, kind: "rect" },
          ]}
        />
      }
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <BarList
          rows={top.map((d) => ({
            key: d.key,
            label: d.label,
            value: d.importance,
            color: d.group === "parameter" ? GROUP_COLOR[d.stage] : GROUP_COLOR[d.group],
          }))}
          format={(v) => `${fmt(v, 2)} GBI`}
        />
        <Heatmap
          rows={top.map((d) => d.key)}
          cols={cqaKeys}
          values={top.map((d) => {
            const mx = Math.max(...cqaKeys.map((k) => d.per_cqa[k] || 0), 1e-9);
            return cqaKeys.map((k) => (d.per_cqa[k] || 0) / mx);
          })}
          rowLabel={(k) => labelOf(meta, k)}
          colLabel={(k) => labelOf(meta, k)}
          mode="sequential"
          legend="relative effect on each CQA"
        />
      </div>
    </Section>
  );
}

function ResponseCurves({ a, meta }: { a: Analysis; meta: Meta }) {
  const win = Object.fromEntries(a.fingerprint.parameters.map((w) => [w.key, w]));
  return (
    <Section
      title="Response curves — how each tunable parameter moves the GBI"
      sub="Partial dependence from the hierarchical model around the golden recipe, averaged over the latest 60 raw-material contexts. Gold band = golden operating window, gold line = golden recipe, blue line = current MBR setpoint."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {a.response_curves.map((c) => {
          const p = meta.parameters.find((x) => x.key === c.key)!;
          const w = win[c.key];
          const best = c.x[c.gbi.indexOf(Math.max(...c.gbi))];
          return (
            <div key={c.key} className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2.5">
              <div className="mb-0.5 text-[11.5px] font-semibold text-[var(--color-ink-2)]">
                {c.label} <span className="font-normal text-[var(--color-muted)]">{c.unit}</span>
              </div>
              <div className="tnum mb-1 text-[10.5px] text-[var(--color-muted)]">
                model optimum ≈ {fmt(best, p.decimals)} · golden {fmt(w.golden.p05, p.decimals)}–{fmt(w.golden.p95, p.decimals)}
              </div>
              <Plot
                height={120}
                lines={[{ id: "gbi", label: "Predicted GBI", color: SERIES[0], x: c.x, y: c.gbi }]}
                vSpans={[{ from: w.golden.p05, to: w.golden.p95, color: GOLD, opacity: 0.14 }]}
                vRules={[
                  { value: c.golden_value, color: GOLD },
                  { value: c.nominal, color: SERIES[0], dash: true },
                ]}
                xFormat={(v) => fmt(v, p.decimals > 1 ? 1 : p.decimals)}
                yFormat={(v) => fmt(v, 0)}
                tipFormat={(v) => fmt(v, 1)}
                xTicks={3}
                yTicks={3}
                margin={{ left: 30, right: 14 }}
              />
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Segments({ a }: { a: Analysis }) {
  const s = a.summary;
  const Table = ({ title, rows }: { title: string; rows: { k: string; n: number; med: number; rate: number; rateLabel: string }[] }) => (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-[var(--color-ink-2)]">{title}</div>
      <table className="w-full text-[12px]">
        <tbody>
          {rows.map((r) => (
            <tr key={r.k} className="border-t border-[var(--color-line)]">
              <td className="py-1.5 pr-2">{r.k}</td>
              <td className="tnum py-1.5 pr-2 text-right text-[var(--color-muted)]">{r.n} batches</td>
              <td className="tnum py-1.5 pr-2 text-right">GBI {fmt(r.med, 1)}</td>
              <td className="tnum py-1.5 text-right">
                {pct(r.rate, 0)} <span className="text-[var(--color-muted)]">{r.rateLabel}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <Section title="Segments" sub="Recipe version, campaign and API supplier — median GBI and success rates">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Table title="Master batch record" rows={s.by_mbr.map((r) => ({ k: r.mbr_version, n: r.batches, med: r.median_gbi, rate: r.rft_rate, rateLabel: "RFT" }))} />
        <Table title="Campaign" rows={s.by_campaign.map((r) => ({ k: r.campaign, n: r.batches, med: r.median_gbi, rate: r.rft_rate, rateLabel: "RFT" }))} />
        <Table
          title="API supplier(s) in the batch"
          rows={s.by_supplier.map((r) => ({ k: r.suppliers, n: r.batches, med: r.median_gbi, rate: r.golden_rate, rateLabel: "golden" }))}
        />
      </div>
      <div className="mt-3 flex items-center gap-2 text-[11.5px] text-[var(--color-ink-2)]">
        <Crown size={13} className="text-[var(--color-gold)]" />
        The v1.1 recipe change and the DoE campaign are visible in the timeline above; the advisor learns from both.
      </div>
    </Section>
  );
}
