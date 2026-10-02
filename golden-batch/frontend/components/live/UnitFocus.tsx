"use client";

import { useState } from "react";
import type { Analysis, Envelopes, LiveState, Meta, RunMeta, Samples } from "@/lib/types";
import { LOT_COLORS, fmt, inSpec, specText } from "@/lib/format";
import TrajectoryChart, { TrajSeries } from "../charts/Trajectory";
import Plot from "../charts/Plot";

const UNIT_PHASE: Record<string, string> = {
  RM: "dispensing",
  GRAN: "granulation",
  FBD: "drying",
  MILL: "milling",
  BLEND: "blending",
  PRESS: "compression",
  QC: "qc",
};

const UNIT_NAMES: Record<string, string> = {
  RM: "Raw materials & dispensing",
  GRAN: "High-shear granulator",
  FBD: "Fluid-bed dryer",
  MILL: "Cone mill",
  BLEND: "Bin blender",
  PRESS: "Rotary tablet press",
  QC: "QC laboratory",
};

function pickRun(state: LiveState, unit: string, lot: string | null): RunMeta | undefined {
  const runs = state.runs.filter((r) => r.unit === unit && (lot === null || r.lot === lot));
  return runs.find((r) => r.status === "running") || [...runs].reverse().find((r) => r.status === "done") || runs[0];
}

export default function UnitFocus({
  meta,
  analysis,
  envelopes,
  state,
  samples,
  unit,
  onUnit,
}: {
  meta: Meta;
  analysis: Analysis | null;
  envelopes: Envelopes | null;
  state: LiveState;
  samples: Record<string, Samples>;
  unit: string;
  onUnit: (u: string) => void;
}) {
  const phase = UNIT_PHASE[unit];
  const isLotUnit = ["GRAN", "FBD", "MILL"].includes(unit);
  const runningLot = state.units[unit]?.lot ?? null;
  const [lotPick, setLotPick] = useState<string | null>(null);
  const lot = isLotUnit ? lotPick ?? runningLot ?? pickRun(state, unit, null)?.lot ?? "A" : null;
  const run = pickRun(state, unit, lot);
  const pdef = meta.phases.find((p) => p.key === phase);
  const mon = analysis?.monitors?.[phase];
  const smp = run ? samples[run.id] : undefined;
  const monitored = meta.monitoring.signals[phase] || [];

  const tabs = ["RM", "GRAN", "FBD", "MILL", "BLEND", "PRESS", "QC"];
  return (
    <div className="card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-2">
          <div className="text-[14px] font-bold">{UNIT_NAMES[unit]}</div>
          <div className="text-[11px] text-[var(--color-muted)]">
            {run
              ? `${run.lot ? `Sub-lot ${run.lot} · ` : ""}${run.status === "running" ? "live" : run.status === "done" ? "completed" : "not started"}${
                  run.disturbances.length ? ` · ${run.disturbances.join(", ")}` : ""
                }`
              : "—"}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button
              key={t}
              onClick={() => {
                setLotPick(null);
                onUnit(t);
              }}
              className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold ${
                t === unit ? "bg-[var(--color-surface-3)] text-[var(--color-ink)]" : "text-[var(--color-muted)] hover:text-[var(--color-ink-2)]"
              }`}
            >
              {t === "RM" ? "Materials" : t === "QC" ? "QC" : UNIT_NAMES[t].split(" ").slice(-1)[0].replace(/^./, (c) => c.toUpperCase())}
            </button>
          ))}
        </div>
        {isLotUnit ? (
          <div className="ml-auto flex items-center gap-1">
            {meta.sublots.map((l) => (
              <button
                key={l}
                onClick={() => setLotPick(l)}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-semibold ${
                  l === lot ? "border-[var(--color-ink-2)] text-[var(--color-ink)]" : "border-[var(--color-line)] text-[var(--color-muted)]"
                }`}
              >
                <span className="inline-block h-2 w-2 rounded-sm" style={{ background: LOT_COLORS[l] }} /> Sub-lot {l}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {unit === "RM" ? (
        <MaterialsTable meta={meta} state={state} />
      ) : unit === "QC" ? (
        <QcTable meta={meta} state={state} />
      ) : pdef ? (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {pdef.signals
              .filter((sg) => !["chopper_speed", "precompression_force", "revolutions"].includes(sg.key))
              .slice(0, 6)
              .map((sg) => {
                const series: TrajSeries[] = [];
                if (isLotUnit) {
                  for (const l of meta.sublots) {
                    if (l === lot) continue;
                    const other = state.runs.find((r) => r.unit === unit && r.lot === l && r.status !== "pending");
                    const os = other ? samples[other.id] : undefined;
                    if (os && os.t.length)
                      series.push({ id: `lot${l}`, label: `Sub-lot ${l}`, color: LOT_COLORS[l] + "88", x: os.m.map((m) => m * 100), y: os.v[sg.key] || [] });
                  }
                }
                if (smp && smp.t.length) {
                  series.push({
                    id: "live",
                    label: lot ? `Sub-lot ${lot}` : "This batch",
                    color: lot ? LOT_COLORS[lot] : "#3987e5",
                    x: smp.m.map((m) => m * 100),
                    y: smp.v[sg.key] || [],
                  });
                }
                const ys = smp?.v[sg.key];
                const latest = ys && ys.length ? ys[ys.length - 1] : null;
                const isMon = monitored.includes(sg.key);
                const alarm = !!state.alarms.find((a) => a.active && a.run === run?.id && a.message.startsWith(sg.label));
                return (
                  <TrajectoryChart
                    key={sg.key}
                    title={sg.label}
                    unit={sg.unit}
                    decimals={sg.decimals}
                    band={envelopes?.[phase]?.[sg.key]}
                    expected={isMon ? run?.expected?.[sg.key] : null}
                    series={series}
                    latest={latest}
                    alarm={alarm}
                    height={118}
                  />
                );
              })}
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(["t2", "spe"] as const).map((k) => {
              const limit = k === "t2" ? mon?.t2_limit : mon?.spe_limit;
              const ys = smp ? smp[k] : [];
              return (
                <div key={k} className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2.5">
                  <div className="mb-1 flex items-baseline justify-between">
                    <div className="text-[11.5px] font-semibold text-[var(--color-ink-2)]">
                      {k === "t2" ? "Hotelling T²" : "SPE (Q)"}{" "}
                      <span className="font-normal text-[var(--color-muted)]">vs golden model · 99% limit {fmt(limit ?? null, 1)}</span>
                    </div>
                    <div className="tnum text-sm font-semibold">{ys.length ? fmt(ys[ys.length - 1], 1) : "—"}</div>
                  </div>
                  <Plot
                    height={92}
                    xDomain={[0, 100]}
                    yDomain={[0, Math.max((limit ?? 1) * 2.2, ...((ys.filter((v) => v !== null) as number[]).map((v) => Math.min(v, (limit ?? 1) * 6))))]}
                    lines={[
                      {
                        id: k,
                        label: k === "t2" ? "T²" : "SPE",
                        color: "#9085e9",
                        x: smp ? smp.m.map((m) => m * 100) : [],
                        y: ys.map((v) => (v === null ? null : Math.min(v, (limit ?? 1) * 6))),
                      },
                    ]}
                    hRules={limit ? [{ value: limit, color: "#d03b3b", label: "99% limit" }] : []}
                    xFormat={(v) => `${v}%`}
                    yFormat={(v) => fmt(v, 0)}
                    tipFormat={(v) => fmt(v, 2)}
                    xTicks={4}
                    yTicks={2}
                    margin={{ left: 30, right: 16 }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 text-[10.5px] text-[var(--color-muted)]">
            x-axis: % of phase (landmark-aligned maturity). Gold band = golden batches P5–P95 · dashed = expected trajectory for this
            batch&apos;s setpoints and raw materials (alarms fire on deviations from it).
          </div>
        </>
      ) : null}
    </div>
  );
}

function MaterialsTable({ meta, state }: { meta: Meta; state: LiveState }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] text-[var(--color-muted)]">
            <th className="py-1.5 pr-3 font-medium">Attribute</th>
            {state.lots.map((l) => (
              <th key={l.lot} className="py-1.5 pr-3 font-medium">
                <span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: LOT_COLORS[l.lot] }} />
                Sub-lot {l.lot}
              </th>
            ))}
            <th className="py-1.5 pr-3 font-medium">Spec</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-[var(--color-line)]">
            <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">API lot · supplier</td>
            {state.lots.map((l) => (
              <td key={l.lot} className="tnum py-1.5 pr-3">
                {l.ids.api_lot} <span className="text-[var(--color-muted)]">· {l.ids.api_supplier.replace("Supplier ", "")}</span>
              </td>
            ))}
            <td />
          </tr>
          <tr className="border-t border-[var(--color-line)]">
            <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">MCC lot · PVP lot</td>
            {state.lots.map((l) => (
              <td key={l.lot} className="tnum py-1.5 pr-3">
                {l.ids.mcc_lot} · {l.ids.pvp_lot}
              </td>
            ))}
            <td />
          </tr>
          {meta.materials
            .filter((m) => m.stage === "S1")
            .map((m) => (
              <tr key={m.key} className="border-t border-[var(--color-line)]">
                <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">
                  {m.label} <span className="text-[var(--color-muted)]">{m.unit}</span>
                </td>
                {state.lots.map((l) => (
                  <td key={l.lot} className="tnum py-1.5 pr-3 font-semibold">
                    {fmt(l.rm[m.key], m.decimals)}
                  </td>
                ))}
                <td className="tnum py-1.5 pr-3 text-[var(--color-muted)]">
                  {m.spec_min}–{m.spec_max}
                </td>
              </tr>
            ))}
          <tr className="border-t border-[var(--color-line)]">
            <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">Mg stearate lot · SSA m²/g</td>
            <td colSpan={3} className="tnum py-1.5 pr-3 font-semibold">
              {state.batch.mgst.lot_id} · {fmt(state.batch.mgst.mgst_ssa, 1)}
            </td>
            <td className="tnum py-1.5 pr-3 text-[var(--color-muted)]">4–14</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function QcTable({ meta, state }: { meta: Meta; state: LiveState }) {
  const qc = state.qc;
  const pred = state.prediction;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[11px] text-[var(--color-muted)]">
            <th className="py-1.5 pr-3 font-medium">Test</th>
            <th className="py-1.5 pr-3 font-medium">Method</th>
            <th className="py-1.5 pr-3 font-medium">Spec</th>
            <th className="py-1.5 pr-3 text-right font-medium">Predicted</th>
            <th className="py-1.5 pr-3 text-right font-medium">Result</th>
            <th className="py-1.5 font-medium" />
          </tr>
        </thead>
        <tbody>
          {meta.cqas.map((q) => {
            const v = qc?.cqa?.[q.key];
            const ok = v !== undefined ? inSpec(q, v) : null;
            return (
              <tr key={q.key} className="border-t border-[var(--color-line)]">
                <td className="py-1.5 pr-3 font-semibold">{q.label}</td>
                <td className="py-1.5 pr-3 text-[var(--color-muted)]">{q.method}</td>
                <td className="tnum py-1.5 pr-3 text-[var(--color-ink-2)]">
                  {specText(q)} {q.unit}
                </td>
                <td className="tnum py-1.5 pr-3 text-right text-[var(--color-ink-2)]">{pred ? fmt(pred.cqa[q.key]?.value, q.decimals) : "—"}</td>
                <td className="tnum py-1.5 pr-3 text-right font-bold">{v !== undefined ? fmt(v, q.decimals) : "pending"}</td>
                <td className="py-1.5">
                  {ok === null ? null : ok ? (
                    <span className="text-[var(--color-good)]">✓ pass</span>
                  ) : (
                    <span className="text-[var(--color-critical)]">✗ OOS</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
