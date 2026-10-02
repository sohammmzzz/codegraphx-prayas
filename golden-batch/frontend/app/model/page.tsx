"use client";

import { useApi } from "@/lib/api";
import type { Analysis, Meta, ModelCard, StageCard } from "@/lib/types";
import { GOLD, SERIES, fmt, pct, signed } from "@/lib/format";
import { ErrorBox, Loading, PageHeader, Section, Stat } from "@/components/ui/Bits";
import Plot from "@/components/charts/Plot";
import { Legend, TipRow } from "@/components/charts/core";

const ALGO_COLORS: Record<string, string> = {
  PLS: SERIES[2],
  "Poly-2 Ridge": SERIES[0],
  "Gradient Boosting": SERIES[1],
  "Gaussian Process": SERIES[6],
};

function labelOf(meta: Meta, key: string) {
  return (
    [...meta.cqas, ...meta.kpis, ...meta.sublot_ipc].find((q) => q.key === key)?.label ?? key
  );
}

function CvBars({ cv, chosen }: { cv: Record<string, number>; chosen: string }) {
  const max = Math.max(...Object.values(cv));
  return (
    <div className="space-y-0.5">
      {Object.entries(cv).map(([k, v]) => (
        <div key={k} className="flex items-center gap-1.5 text-[10.5px]">
          <div className="w-[88px] truncate text-[var(--color-muted)]">{k}</div>
          <div className="h-2 rounded" style={{ width: `${(v / max) * 90}px`, background: ALGO_COLORS[k] ?? "#7d879c", opacity: k === chosen ? 1 : 0.4 }} />
          <span className="tnum text-[var(--color-ink-2)]">{v.toPrecision(3)}</span>
        </div>
      ))}
    </div>
  );
}

function StageTable({ meta, rows, title }: { meta: Meta; rows: Record<string, StageCard>; title: string }) {
  return (
    <div className="overflow-x-auto">
      <div className="mb-1 text-[12.5px] font-semibold text-[var(--color-ink-2)]">{title}</div>
      <table className="w-full min-w-[720px] text-[12px]">
        <thead>
          <tr className="text-left text-[11px] text-[var(--color-muted)]">
            <th className="py-1.5 font-medium">Target</th>
            <th className="py-1.5 font-medium">Chosen model</th>
            <th className="py-1.5 font-medium">5-fold CV RMSE (train period)</th>
            <th className="py-1.5 text-right font-medium">Test R²</th>
            <th className="py-1.5 text-right font-medium">Test RMSE</th>
            <th className="py-1.5 text-right font-medium">Naive RMSE</th>
            <th className="py-1.5 text-right font-medium">Skill</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(rows).map(([k, r]) => (
            <tr key={k} className="border-t border-[var(--color-line)] align-top">
              <td className="py-1.5 pr-2 font-semibold">{labelOf(meta, k)}</td>
              <td className="py-1.5 pr-2">
                <span className="chip" style={{ borderColor: ALGO_COLORS[r.algorithm] }}>
                  {r.algorithm}
                </span>
              </td>
              <td className="py-1.5 pr-2">
                <CvBars cv={r.cv_rmse} chosen={r.algorithm} />
              </td>
              <td className="tnum py-1.5 text-right">{fmt(r.test.r2, 3)}</td>
              <td className="tnum py-1.5 text-right">{r.test.rmse.toPrecision(3)}</td>
              <td className="tnum py-1.5 text-right text-[var(--color-muted)]">{r.baseline_rmse.toPrecision(3)}</td>
              <td className="tnum py-1.5 text-right font-semibold">{pct(1 - r.test.rmse / r.baseline_rmse, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ModelPage() {
  const { data: card, error } = useApi<ModelCard>("/api/model-card");
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: a } = useApi<Analysis>("/api/analysis");
  if (error) return <ErrorBox error={error} />;
  if (!card || !meta || !a) return <Loading label="Loading model card…" />;
  const bt = a.backtest;
  const chainR2 = meta.cqas.map((q) => card.chain[q.key].r2).sort((x, y) => x - y);
  const median = chainR2[Math.floor(chainR2.length / 2)];
  const sorted = [...bt.rows].sort((x, y) => x.actual_gbi - y.actual_gbi);

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Model & validation"
        sub={
          <>
            Two-stage hierarchical model mirroring the process genealogy — sub-lot model (raw materials + granulation/drying parameters → IPC)
            chained into a batch model (aggregated IPC + blend/press parameters → CQAs). Trained on {card.split.train_batches} batches (
            {card.split.train_period[0]} → {card.split.train_period[1]}), tested on the following {card.split.test_batches} batches (
            {card.split.test_period[0]} → {card.split.test_period[1]}).
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="GBI rank correlation (pre-batch)" value={fmt(card.gbi.spearman, 2)} sub="Spearman, held-out period" />
        <Stat label="GBI R² (released batches)" value={fmt(card.gbi.r2_released, 2)} sub={`MAE ${fmt(card.gbi.mae_released, 1)} GBI points`} />
        <Stat label="Median CQA R² (pre-batch)" value={fmt(median, 2)} sub="before any sub-lot is made" />
        <Stat label="Right-first-time calls" value={pct(card.rft.accuracy, 1)} sub={`${card.rft.n_rejected} rejected in ${card.rft.n_test} test batches`} />
        <Stat label="Advisor backtest" value={signed(bt.advisor.mean_gbi - bt.as_run.mean_gbi, 1)} tone="#0ca30c" sub={`mean GBI ${fmt(bt.as_run.mean_gbi, 1)} → ${fmt(bt.advisor.mean_gbi, 1)}`} />
        <Stat label="Golden-class rate" value={`${pct(bt.as_run.golden_rate)} → ${pct(bt.advisor.golden_rate)}`} tone={GOLD} sub={`static golden recipe: ${pct(bt.static_golden.golden_rate)}`} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4">
        <Section
          title="Closed-loop backtest on the digital twin"
          sub={`Each of the ${bt.n} held-out batches is re-run with (a) its recorded setpoints, (b) the static golden recipe (median of golden batches) and (c) the advisor's batch-specific recipe — same raw materials, humidity, equipment events and random variation. The advisor uses a model trained only on earlier batches.`}
        >
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[0.8fr_1.6fr]">
            <div className="space-y-3">
              {(
                [
                  ["As produced", bt.as_run, "#5b6f96"],
                  ["Static golden recipe", bt.static_golden, "#9085e9"],
                  ["Golden Batch Advisor", bt.advisor, GOLD],
                ] as const
              ).map(([label, s, col]) => (
                <div key={label}>
                  <div className="mb-1 flex justify-between text-[12px]">
                    <span className="font-semibold">{label}</span>
                    <span className="tnum text-[var(--color-ink-2)]">
                      mean GBI <b className="text-[var(--color-ink)]">{fmt(s.mean_gbi, 1)}</b> · RFT {pct(s.rft_rate, 0)} · golden {pct(s.golden_rate, 0)}
                    </span>
                  </div>
                  <div className="h-3 rounded bg-[var(--color-surface-3)]">
                    <div className="h-3 rounded" style={{ width: `${s.mean_gbi}%`, background: col }} />
                  </div>
                </div>
              ))}
              <div className="text-[11.5px] text-[var(--color-ink-2)]">
                The advisor improved {pct(bt.improved_rate, 0)} of batches and beat the static golden recipe on {pct(bt.advisor_beats_static, 0)} of
                them — because it adapts the recipe to each batch&apos;s raw materials and conditions, while copying the golden batch&apos;s settings
                does not.
              </div>
            </div>
            <Plot
              height={250}
              hover="nearest"
              xDomain={[0, sorted.length + 1]}
              yDomain={[0, 100]}
              hRules={[{ value: bt.golden_threshold, color: GOLD, label: "golden threshold" }]}
              dots={[
                { id: "as", label: "As produced", color: "#5b6f96", x: sorted.map((_, i) => i + 1), y: sorted.map((r) => r.actual_gbi), r: 3, meta: sorted },
                { id: "ai", label: "Advisor", color: GOLD, x: sorted.map((_, i) => i + 1), y: sorted.map((r) => r.ai_gbi), r: 3.5, meta: sorted },
              ]}
              lines={sorted.map((r, i) => ({
                id: `l${i}`,
                label: "",
                color: "#3a4560",
                x: [i + 1, i + 1],
                y: [r.actual_gbi, r.ai_gbi],
                width: 1,
                hideInTooltip: true,
              }))}
              xFormat={(v) => (v ? `${v}` : "")}
              yFormat={(v) => fmt(v, 0)}
              renderTooltip={(h) => {
                if (!h.dot) return null;
                const r = (h.dot.series.meta as typeof sorted)[h.dot.i];
                return (
                  <>
                    <div className="mb-1 font-semibold">{r.batch_no}</div>
                    <TipRow color="#5b6f96" label="as produced" value={fmt(r.actual_gbi, 1)} />
                    <TipRow color={GOLD} label="advisor (twin)" value={fmt(r.ai_gbi, 1)} />
                    <TipRow color="#9085e9" label="static golden recipe" value={fmt(r.golden_gbi, 1)} />
                    <TipRow label="tweaks" value={String(r.n_tweaks)} />
                  </>
                );
              }}
              legend={[
                { label: "As produced", color: "#5b6f96", kind: "dot" },
                { label: "With advisor recipe", color: GOLD, kind: "dot" },
              ]}
              margin={{ left: 30, top: 14 }}
            />
          </div>
        </Section>

        <Section title="Pre-batch prediction vs reality" sub="Chained prediction made before the batch starts (raw materials + setpoints only), held-out period">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[...meta.cqas.map((q) => q.key)].map((k) => {
              const s = card.scatter.chain[k];
              const q = meta.cqas.find((x) => x.key === k)!;
              const lo = Math.min(...s.actual, ...s.pred);
              const hi = Math.max(...s.actual, ...s.pred);
              const pad = (hi - lo) * 0.06;
              return (
                <div key={k} className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2.5">
                  <div className="mb-1 flex justify-between text-[11.5px]">
                    <span className="font-semibold text-[var(--color-ink-2)]">
                      {q.label} <span className="font-normal text-[var(--color-muted)]">{q.unit}</span>
                    </span>
                    <span className="tnum text-[var(--color-muted)]">R² {fmt(card.chain[k].r2, 2)}</span>
                  </div>
                  <Plot
                    height={150}
                    hover="nearest"
                    diagonal
                    xDomain={[lo - pad, hi + pad]}
                    yDomain={[lo - pad, hi + pad]}
                    dots={[{ id: "p", label: "batches", color: SERIES[0], x: s.pred, y: s.actual, r: 2.6 }]}
                    xFormat={(v) => fmt(v, q.decimals > 2 ? 2 : q.decimals)}
                    yFormat={(v) => fmt(v, q.decimals > 2 ? 2 : q.decimals)}
                    xTicks={3}
                    yTicks={3}
                    renderTooltip={(h) =>
                      h.dot ? (
                        <>
                          <TipRow label="predicted" value={fmt(s.pred[h.dot.i], q.decimals)} />
                          <TipRow label="actual" value={fmt(s.actual[h.dot.i], q.decimals)} />
                        </>
                      ) : null
                    }
                    margin={{ left: 38, right: 10 }}
                  />
                  <div className="text-center text-[10px] text-[var(--color-muted)]">predicted → · ↑ actual</div>
                </div>
              );
            })}
          </div>
        </Section>

        <Section title="Model selection" sub="Per target, the candidate families (PLS, quadratic ridge, gradient boosting and — for the batch-level model — a Gaussian process) are cross-validated on the training period; the lowest-RMSE family is refitted and kept.">
          <div className="mb-3">
            <Legend items={Object.entries(ALGO_COLORS).map(([k, c]) => ({ label: k, color: c, kind: "rect" as const }))} />
          </div>
          <div className="space-y-6">
            <StageTable meta={meta} rows={card.stage2} title="Stage 2 — batch CQAs, yield and cycle time (inputs: measured sub-lot IPC + blend/press setpoints)" />
            <StageTable meta={meta} rows={card.stage1} title="Stage 1 — sub-lot IPC (inputs: raw materials + granulation/drying setpoints)" />
            <StageTable meta={meta} rows={card.vm} title="IIoT soft sensor — sub-lot IPC from sensor signatures (available the moment drying ends)" />
          </div>
        </Section>

        <Section title="Recipe-adaptive golden monitoring models" sub="Expected trajectory = f(setpoints, raw materials); residuals scored with T² and SPE (99% limits)">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-[var(--color-muted)]">
                <th className="py-1.5 font-medium">Phase</th>
                <th className="py-1.5 font-medium">Expected-trajectory R² per signal</th>
                <th className="py-1.5 text-right font-medium">PCs</th>
                <th className="py-1.5 text-right font-medium">T² limit</th>
                <th className="py-1.5 text-right font-medium">SPE limit</th>
                <th className="py-1.5 text-right font-medium">Reference batches</th>
              </tr>
            </thead>
            <tbody>
              {Object.values(a.monitors).map((m) => (
                <tr key={m.phase} className="border-t border-[var(--color-line)]">
                  <td className="py-1.5 font-semibold capitalize">{m.phase}</td>
                  <td className="py-1.5 text-[var(--color-ink-2)]">
                    {Object.entries(m.expected_r2)
                      .map(([k, v]) => `${k.replace(/_/g, " ")} ${fmt(v, 2)}`)
                      .join(" · ")}
                  </td>
                  <td className="tnum py-1.5 text-right">{m.components}</td>
                  <td className="tnum py-1.5 text-right">{fmt(m.t2_limit, 1)}</td>
                  <td className="tnum py-1.5 text-right">{fmt(m.spe_limit, 1)}</td>
                  <td className="tnum py-1.5 text-right">{m.n_batches}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    </div>
  );
}
