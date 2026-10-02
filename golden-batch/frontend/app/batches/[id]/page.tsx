"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Bot, Crown, FlaskConical, LoaderCircle, Sparkles, TriangleAlert } from "lucide-react";
import { getJSON, useApi } from "@/lib/api";
import type { Analysis, BatchAdvice, BatchDetail, BatchTrajectories, Envelopes, Meta, VarWindow } from "@/lib/types";
import { GOLD, LOT_COLORS, fmt, inSpec, signed, specText } from "@/lib/format";
import { ErrorBox, Loading, Section, Seg } from "@/components/ui/Bits";
import { Bullet, Gauge } from "@/components/charts/Small";
import TrajectoryChart, { TrajSeries } from "@/components/charts/Trajectory";
import { Legend } from "@/components/charts/core";

type Row = Record<string, string | number | null>;

export default function BatchPage() {
  const { id } = useParams<{ id: string }>();
  const { data: d, error } = useApi<BatchDetail>(`/api/batches/${id}`);
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: analysis } = useApi<Analysis>("/api/analysis");
  const { data: tr } = useApi<BatchTrajectories>(`/api/batches/${id}/trajectories`);
  const { data: env } = useApi<Envelopes>("/api/envelopes");
  if (error) return <ErrorBox error={error} />;
  if (!d || !meta) return <Loading label={`Loading ${id}…`} />;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = d.batch as Record<string, any>;
  const golden = Boolean(b.golden);
  const rft = Boolean(b.right_first_time);
  const win = Object.fromEntries((analysis?.fingerprint.parameters ?? []).map((w) => [w.key, w]));
  const ipcWin = Object.fromEntries((analysis?.fingerprint.ipc ?? []).map((w) => [w.key, w]));

  return (
    <div className="mx-auto max-w-[1500px]">
      <Link href="/batches" className="mb-2 inline-flex items-center gap-1 text-[12px] text-[var(--color-muted)] hover:text-[var(--color-ink)]">
        <ArrowLeft size={13} /> Batch records
      </Link>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="tnum text-[24px] font-bold tracking-tight">{b.batch_no}</h1>
        {golden ? (
          <span className="chip !border-[var(--color-gold)]/60 !text-[var(--color-gold-2)]">
            <Crown size={12} /> Golden batch
          </span>
        ) : null}
        <span className={`chip ${rft ? "!text-[var(--color-good)]" : "!text-[var(--color-critical)]"}`}>
          {rft ? "✓ Released" : `✗ Rejected — ${b.oos}`}
        </span>
        <span className="chip">
          {b.campaign} · MBR {b.mbr_version}
        </span>
        <span className="chip">
          {b.start?.replace("T", " ")} → {b.end?.slice(11)}
        </span>
        <span className="chip">
          rank #{d.rank} of {d.of}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="card flex flex-col items-center justify-center p-4 xl:col-span-3">
          <Gauge value={Number(b.gbi)} threshold={d.golden_threshold} label="Golden Batch Index" size={190} />
          <div className="mt-2 grid w-full grid-cols-2 gap-2 text-[12px]">
            <div className="rounded-lg bg-[var(--color-surface-2)] p-2">
              <div className="text-[var(--color-muted)]">Quality D</div>
              <div className="tnum font-bold">{fmt(Number(b.D_quality), 3)}</div>
            </div>
            <div className="rounded-lg bg-[var(--color-surface-2)] p-2">
              <div className="text-[var(--color-muted)]">Ops D</div>
              <div className="tnum font-bold">{fmt(Number(b.D_ops), 3)}</div>
            </div>
            <div className="rounded-lg bg-[var(--color-surface-2)] p-2">
              <div className="text-[var(--color-muted)]">Yield</div>
              <div className="tnum font-bold">{fmt(Number(b.batch_yield), 2)} %</div>
            </div>
            <div className="rounded-lg bg-[var(--color-surface-2)] p-2">
              <div className="text-[var(--color-muted)]">Cycle time</div>
              <div className="tnum font-bold">{fmt(Number(b.cycle_time), 2)} h</div>
            </div>
          </div>
          {b.events ? (
            <div className="mt-3 flex w-full items-start gap-1.5 rounded-lg border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 p-2 text-[11.5px] text-[var(--color-warning)]">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" /> {String(b.events)}
            </div>
          ) : null}
        </div>

        <div className="card p-4 xl:col-span-9">
          <div className="mb-2 text-[14px] font-bold">QC release results</div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-[var(--color-muted)]">
                <th className="py-1 font-medium">CQA</th>
                <th className="py-1 font-medium">Spec</th>
                <th className="py-1 font-medium">Result vs spec</th>
                <th className="py-1 text-right font-medium">Value</th>
                <th className="py-1 text-right font-medium">Desirability</th>
                <th className="py-1 text-right font-medium">Golden median</th>
              </tr>
            </thead>
            <tbody>
              {meta.cqas.map((q) => {
                const v = Number(b[q.key]);
                const gw = analysis?.fingerprint.quality.find((w) => w.key === q.key);
                return (
                  <tr key={q.key} className="border-t border-[var(--color-line)]">
                    <td className="py-1 pr-2 font-semibold">{q.label}</td>
                    <td className="tnum py-1 pr-2 text-[var(--color-muted)]">
                      {specText(q)} {q.unit}
                    </td>
                    <td className="w-[38%] py-1 pr-3">
                      <Bullet q={q} value={null} measured={v} alt={gw?.golden.p50 ?? null} height={22} />
                    </td>
                    <td className={`tnum py-1 text-right font-bold ${inSpec(q, v) ? "" : "text-[var(--color-critical)]"}`}>
                      {fmt(v, q.decimals)}
                    </td>
                    <td className="tnum py-1 text-right">{fmt(d.desirability[q.key], 2)}</td>
                    <td className="tnum py-1 text-right text-[var(--color-gold-2)]">{gw ? fmt(gw.golden.p50, q.decimals) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-2">
            <Legend
              items={[
                { label: "This batch", color: "#f3f5f9", kind: "rect" },
                { label: "Golden median", color: GOLD, kind: "dot" },
                { label: "Spec limit", color: "#d03b3b", kind: "line" },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4">
        <GenealogyView d={d} />
        <SublotTable meta={meta} d={d} win={win} ipcWin={ipcWin} />
        {tr && env ? <Trajectories meta={meta} tr={tr} env={env} /> : null}
        <Counterfactual id={id} meta={meta} />
      </div>
    </div>
  );
}

function GenealogyView({ d }: { d: BatchDetail }) {
  const b = d.batch;
  const lotById = Object.fromEntries(d.lots.map((l) => [String(l.lot_id), l]));
  const lots = d.sublots as Row[];
  return (
    <Section title="Genealogy" sub="Raw-material lots → granulation sub-lots → one batch number → QC">
      <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[1.2fr_auto_1fr_auto_0.9fr]">
        <div className="space-y-2">
          {lots.map((s) => {
            const api = lotById[String(s.api_lot)];
            const mcc = lotById[String(s.mcc_lot)];
            const pvp = lotById[String(s.pvp_lot)];
            return (
              <div key={String(s.lot)} className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-2)] p-2 text-[11px]">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <span className="inline-block h-2 w-2 rounded-sm" style={{ background: LOT_COLORS[String(s.lot)] }} /> Lots for sub-lot {String(s.lot)}
                </div>
                <div className="tnum grid grid-cols-3 gap-2">
                  <div>
                    <div className="text-[var(--color-muted)]">API · {String(s.api_supplier).replace("Supplier ", "Sup. ")}</div>
                    <div>{String(s.api_lot)}</div>
                    <div className="text-[var(--color-ink-2)]">
                      {fmt(Number(api?.api_d50), 0)} µm · {fmt(Number(api?.api_moisture), 2)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--color-muted)]">MCC</div>
                    <div>{String(s.mcc_lot)}</div>
                    <div className="text-[var(--color-ink-2)]">LOD {fmt(Number(mcc?.mcc_moisture), 2)}%</div>
                  </div>
                  <div>
                    <div className="text-[var(--color-muted)]">PVP</div>
                    <div>{String(s.pvp_lot)}</div>
                    <div className="text-[var(--color-ink-2)]">K {fmt(Number(pvp?.pvp_k_value), 1)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <ArrowRight className="hidden text-[var(--color-muted)] lg:block" />
        <div className="space-y-2">
          {lots.map((s) => (
            <div
              key={String(s.lot)}
              className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-2)] p-2 text-[11px]"
              style={{ borderLeftColor: LOT_COLORS[String(s.lot)], borderLeftWidth: 3 }}
            >
              <div className="tnum font-semibold">{String(s.sublot_id)}</div>
              <div className="tnum mt-0.5 grid grid-cols-2 text-[var(--color-ink-2)]">
                <span>LOD {fmt(Number(s.granule_lod), 2)}%</span>
                <span>D50 {fmt(Number(s.granule_d50), 0)} µm</span>
                <span>Fines {fmt(Number(s.fines_pct), 1)}%</span>
                <span>Dry {fmt(Number(s.drying_time), 0)} min</span>
              </div>
              {s.events ? <div className="mt-1 text-[var(--color-warning)]">⚠ {String(s.events)}</div> : null}
            </div>
          ))}
        </div>
        <ArrowRight className="hidden text-[var(--color-gold)] lg:block" />
        <div className="rounded-xl border border-[var(--color-gold)]/40 bg-[var(--color-gold)]/[0.06] p-3 text-[11.5px]">
          <div className="tnum text-[13px] font-bold text-[var(--color-gold-2)]">{String(b.batch_no)}</div>
          <div className="mt-1 text-[var(--color-ink-2)]">
            Mg stearate {String(b.mgst_lot)} · {fmt(Number(b.mgst_ssa), 1)} m²/g
          </div>
          <div className="text-[var(--color-ink-2)]">Process air {fmt(Number(b.ambient_rh), 0)} %RH</div>
          <div className="tnum mt-2 grid grid-cols-2 gap-1 text-[var(--color-ink-2)]">
            <span>Blend RSD {fmt(Number(b.blend_rsd), 2)}%</span>
            <span>Wt RSD {fmt(Number(b.tablet_weight_rsd), 2)}%</span>
            <span>Eject {fmt(Number(b.ejection_force), 0)} N</span>
            <span>{fmt(Number(b.tablets_produced), 0)}k tablets</span>
          </div>
          <div className="mt-2 flex items-center gap-1 font-semibold">
            <FlaskConical size={12} /> {b.right_first_time ? "QC: all tests passed" : `QC: out of spec (${b.oos})`}
          </div>
        </div>
      </div>
    </Section>
  );
}

function SublotTable({ meta, d, win, ipcWin }: { meta: Meta; d: BatchDetail; win: Record<string, VarWindow>; ipcWin: Record<string, VarWindow> }) {
  const lots = d.sublots as Row[];
  const b = d.batch;
  const flag = (w: VarWindow | undefined, v: number) => (w && (v < w.golden.p05 || v > w.golden.p95) ? "text-[var(--color-warning)]" : "");
  return (
    <Section
      title="Process parameters & IPC vs the golden window"
      sub="Setpoint → as executed (from the IIoT historian). Amber = outside the golden P5–P95 window."
    >
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-[11px] text-[var(--color-muted)]">
              <th className="py-1 font-medium">Stage 1 parameter</th>
              {lots.map((s) => (
                <th key={String(s.lot)} className="py-1 text-right font-medium">
                  <span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: LOT_COLORS[String(s.lot)] }} />
                  {String(s.lot)}
                </th>
              ))}
              <th className="py-1 text-right font-medium">Golden</th>
            </tr>
          </thead>
          <tbody>
            {meta.parameters
              .filter((p) => p.stage === "S1")
              .map((p) => (
                <tr key={p.key} className="border-t border-[var(--color-line)]">
                  <td className="py-1 pr-2">
                    {p.label} <span className="text-[var(--color-muted)]">{p.unit}</span>
                  </td>
                  {lots.map((s) => {
                    const sp = Number(s[`sp_${p.key}`]);
                    const act = Number(s[p.key]);
                    return (
                      <td key={String(s.lot)} className={`tnum py-1 text-right ${flag(win[p.key], act)}`}>
                        <span className="text-[var(--color-muted)]">{fmt(sp, p.decimals)} → </span>
                        {fmt(act, p.decimals)}
                      </td>
                    );
                  })}
                  <td className="tnum py-1 text-right text-[var(--color-ink-2)]">
                    {win[p.key] ? `${fmt(win[p.key].golden.p05, p.decimals)}–${fmt(win[p.key].golden.p95, p.decimals)}` : "—"}
                  </td>
                </tr>
              ))}
            {meta.sublot_ipc.map((q) => (
              <tr key={q.key} className="border-t border-[var(--color-line)]">
                <td className="py-1 pr-2 text-[var(--color-ink-2)]">
                  IPC · {q.label} <span className="text-[var(--color-muted)]">{q.unit}</span>
                </td>
                {lots.map((s) => (
                  <td key={String(s.lot)} className={`tnum py-1 text-right ${flag(ipcWin[q.key], Number(s[q.key]))}`}>
                    {fmt(Number(s[q.key]), q.decimals)}
                  </td>
                ))}
                <td className="tnum py-1 text-right text-[var(--color-ink-2)]">
                  {ipcWin[q.key] ? `${fmt(ipcWin[q.key].golden.p05, q.decimals)}–${fmt(ipcWin[q.key].golden.p95, q.decimals)}` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="h-fit w-full text-[12px]">
          <thead>
            <tr className="text-left text-[11px] text-[var(--color-muted)]">
              <th className="py-1 font-medium">Stage 2 parameter</th>
              <th className="py-1 text-right font-medium">Setpoint → actual</th>
              <th className="py-1 text-right font-medium">Golden</th>
            </tr>
          </thead>
          <tbody>
            {meta.parameters
              .filter((p) => p.stage === "S2")
              .map((p) => (
                <tr key={p.key} className="border-t border-[var(--color-line)]">
                  <td className="py-1 pr-2">
                    {p.label} <span className="text-[var(--color-muted)]">{p.unit}</span>
                  </td>
                  <td className={`tnum py-1 text-right ${flag(win[p.key], Number(b[p.key]))}`}>
                    <span className="text-[var(--color-muted)]">{fmt(Number(b[`sp_${p.key}`]), p.decimals)} → </span>
                    {fmt(Number(b[p.key]), p.decimals)}
                  </td>
                  <td className="tnum py-1 text-right text-[var(--color-ink-2)]">
                    {win[p.key] ? `${fmt(win[p.key].golden.p05, p.decimals)}–${fmt(win[p.key].golden.p95, p.decimals)}` : "—"}
                  </td>
                </tr>
              ))}
            {meta.batch_ipc.map((s) => (
              <tr key={s.key} className="border-t border-[var(--color-line)]">
                <td className="py-1 pr-2 text-[var(--color-ink-2)]">
                  IPC · {s.label} <span className="text-[var(--color-muted)]">{s.unit}</span>
                </td>
                <td className="tnum py-1 text-right">{fmt(Number(b[s.key]), s.decimals)}</td>
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Trajectories({ meta, tr, env }: { meta: Meta; tr: BatchTrajectories; env: Envelopes }) {
  const [phase, setPhase] = useState("granulation");
  const pdef = meta.phases.find((p) => p.key === phase)!;
  const isLot = ["granulation", "drying", "milling"].includes(phase);
  return (
    <Section
      title="IIoT trajectories vs the golden envelope"
      sub="Replayed from the plant historian and aligned on the phase-maturity axis"
      right={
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
      }
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {pdef.signals.map((sg) => {
          const series: TrajSeries[] = isLot
            ? meta.sublots.map((l) => ({
                id: l,
                label: `Sub-lot ${l}`,
                color: LOT_COLORS[l],
                x: tr.grid.map((g) => g * 100),
                y: tr.sublots[l][phase].aligned[sg.key] ?? [],
              }))
            : [{ id: "b", label: "This batch", color: "#3987e5", x: tr.grid.map((g) => g * 100), y: tr.batch[phase].aligned[sg.key] ?? [] }];
          return <TrajectoryChart key={sg.key} title={sg.label} unit={sg.unit} decimals={sg.decimals} band={env[phase]?.[sg.key]} series={series} height={130} />;
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Legend
          items={[
            ...(isLot ? meta.sublots.map((l) => ({ label: `Sub-lot ${l}`, color: LOT_COLORS[l], kind: "line" as const })) : [{ label: "This batch", color: "#3987e5", kind: "line" as const }]),
            { label: "Golden P5–P95", color: GOLD, kind: "band" },
            { label: "Golden median", color: GOLD, kind: "line" },
          ]}
        />
        <div className="tnum text-[11px] text-[var(--color-muted)]">
          Durations:{" "}
          {isLot
            ? meta.sublots.map((l) => `${l} ${fmt(tr.sublots[l][phase].duration, 0)} min`).join(" · ")
            : `${fmt(tr.batch[phase].duration, 0)} min`}
        </div>
      </div>
    </Section>
  );
}

function Counterfactual({ id, meta }: { id: string; meta: Meta }) {
  const [res, setRes] = useState<BatchAdvice | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = () => {
    setBusy(true);
    setErr(null);
    getJSON<BatchAdvice>(`/api/batches/${id}/advice`)
      .then(setRes)
      .catch((e) => setErr(String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Section
      title="What would the Golden Batch Advisor have done?"
      sub="The advisor sees only what was known before the batch started (raw materials, humidity). Its recipe is then re-run in the digital twin with the same materials, equipment events and random variation."
      right={
        <button className="btn btn-gold" onClick={run} disabled={busy}>
          {busy ? <LoaderCircle size={14} className="spin" style={{ animationDuration: "0.9s" }} /> : <Bot size={14} />}
          {res ? "Recompute" : "Ask the advisor"}
        </button>
      }
    >
      {err ? <div className="text-[12px] text-[var(--color-critical)]">{err}</div> : null}
      {!res ? (
        <div className="text-[12px] text-[var(--color-muted)]">Runs the recipe optimiser (≈2 s) and a counterfactual simulation of this batch.</div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_1.2fr]">
          <div>
            <div className="mb-2 flex items-center gap-4">
              <div>
                <div className="text-[11px] text-[var(--color-muted)]">As produced</div>
                <div className="tnum text-[26px] font-bold">{fmt(res.simulated.actual.gbi, 1)}</div>
              </div>
              <ArrowRight className="text-[var(--color-gold)]" />
              <div>
                <div className="text-[11px] text-[var(--color-muted)]">With advisor recipe (digital twin)</div>
                <div className="tnum text-[26px] font-bold text-[var(--color-gold-2)]">{fmt(res.simulated.advisor.gbi, 1)}</div>
              </div>
              <div className="chip !text-[var(--color-good)]">{signed(res.simulated.advisor.gbi - res.simulated.actual.gbi, 1)} GBI</div>
            </div>
            {res.tweaks.length === 0 ? (
              <div className="text-[12px] text-[var(--color-ink-2)]">The advisor would not have changed this recipe.</div>
            ) : (
              <div className="space-y-1.5">
                {res.tweaks.map((t) => {
                  const p = meta.parameters.find((x) => x.key === t.key)!;
                  return (
                    <div key={t.key} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-[12px]">
                      <div className="min-w-0">
                        <div className="font-semibold">{t.label}</div>
                        <div className="truncate text-[11px] text-[var(--color-muted)]">{t.rationale}</div>
                      </div>
                      <div className="tnum shrink-0 text-right font-semibold">
                        {fmt(t.current, p.decimals)} → <span className="text-[var(--color-gold-2)]">{fmt(t.recommended, p.decimals)}</span>{" "}
                        <span className="text-[11px] font-normal text-[var(--color-muted)]">{t.unit}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[11px] text-[var(--color-muted)]">
                <th className="py-1 font-medium">CQA</th>
                <th className="py-1 text-right font-medium">As produced</th>
                <th className="py-1 text-right font-medium">Advisor (twin)</th>
                <th className="py-1 text-right font-medium">Advisor (predicted)</th>
              </tr>
            </thead>
            <tbody>
              {meta.cqas.map((q) => {
                const a0 = res.simulated.actual.cqa[q.key];
                const a1 = res.simulated.advisor.cqa[q.key];
                return (
                  <tr key={q.key} className="border-t border-[var(--color-line)]">
                    <td className="py-1">{q.label}</td>
                    <td className={`tnum py-1 text-right ${inSpec(q, a0) ? "" : "text-[var(--color-critical)]"}`}>{fmt(a0, q.decimals)}</td>
                    <td className={`tnum py-1 text-right font-semibold ${inSpec(q, a1) ? "text-[var(--color-gold-2)]" : "text-[var(--color-critical)]"}`}>
                      {fmt(a1, q.decimals)}
                    </td>
                    <td className="tnum py-1 text-right text-[var(--color-muted)]">{fmt(res.recommended.cqa[q.key]?.value, q.decimals)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="text-[11px] text-[var(--color-muted)] xl:col-span-2">
            <Sparkles size={12} className="mr-1 inline text-[var(--color-gold)]" />
            Predicted GBI {fmt(res.current.gbi_soft, 1)} → {fmt(res.recommended.gbi_soft, 1)} · simulated {fmt(res.simulated.actual.gbi, 1)} →{" "}
            {fmt(res.simulated.advisor.gbi, 1)}
          </div>
        </div>
      )}
    </Section>
  );
}
