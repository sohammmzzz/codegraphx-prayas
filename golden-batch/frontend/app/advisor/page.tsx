"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, FlaskConical, LoaderCircle, RotateCcw, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { postJSON, useApi } from "@/lib/api";
import type { Advice, Analysis, Meta, Parameter, Prediction } from "@/lib/types";
import { GOLD, fmt, pct, signed } from "@/lib/format";
import { ErrorBox, Loading, PageHeader } from "@/components/ui/Bits";
import { Bullet, Gauge } from "@/components/charts/Small";

type Dict = Record<string, number>;

const TYPICAL: Dict = {
  api_d50: 55,
  api_moisture: 0.3,
  api_assay: 99.8,
  api_bulk_density: 0.34,
  mcc_moisture: 4.5,
  pvp_k_value: 29.5,
  mgst_ssa: 9.0,
  ambient_rh: 45,
};

const PRESETS: { key: string; label: string; sub: string; v: Partial<Dict> }[] = [
  { key: "typical", label: "Typical lots", sub: "Supplier A API, dry season", v: {} },
  { key: "wet", label: "Monsoon", sub: "Wet API & MCC, 68 %RH air", v: { api_moisture: 0.62, mcc_moisture: 5.6, ambient_rh: 68 } },
  { key: "coarse", label: "Coarse API", sub: "Supplier B, D50 82 µm", v: { api_d50: 82, api_bulk_density: 0.3 } },
  { key: "fine", label: "Fine API", sub: "D50 32 µm", v: { api_d50: 32, api_bulk_density: 0.37 } },
  { key: "mgst", label: "High-SSA MgSt", sub: "lubricant SSA 12.5 m²/g", v: { mgst_ssa: 12.5 } },
  { key: "dry", label: "Dry winter day", sub: "30 %RH, dry MCC", v: { ambient_rh: 30, mcc_moisture: 3.8 } },
];

interface SimResult {
  gbi: number;
  rft: boolean;
  cqa: Dict;
  kpi: Dict;
}

function Slider({
  label,
  unit,
  value,
  min,
  max,
  step,
  decimals,
  onChange,
  band,
  marker,
  rec,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals: number;
  onChange: (v: number) => void;
  band?: [number, number] | null;
  marker?: number | null;
  rec?: number | null;
}) {
  const pos = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="py-1.5">
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="text-[var(--color-ink-2)]">{label}</span>
        <span className="tnum font-semibold">
          {fmt(value, decimals)} <span className="font-normal text-[var(--color-muted)]">{unit}</span>
          {rec !== null && rec !== undefined && Math.abs(rec - value) > step / 2 ? (
            <span className="ml-1.5 text-[var(--color-gold-2)]">→ {fmt(rec, decimals)}</span>
          ) : null}
        </span>
      </div>
      <div className="relative">
        <div className="pointer-events-none absolute left-0 right-0 top-[9px] h-[4px] rounded bg-[var(--color-axis)]" />
        {band ? (
          <div
            className="pointer-events-none absolute top-[9px] h-[4px] rounded bg-[var(--color-gold)]/70"
            style={{ left: pos(band[0]), width: `calc(${pos(band[1])} - ${pos(band[0])})`, zIndex: 1 }}
          />
        ) : null}
        {marker !== null && marker !== undefined ? (
          <div
            className="pointer-events-none absolute top-[16px] z-[1] h-0 w-0 border-x-[4px] border-b-[6px] border-x-transparent border-b-[var(--color-s1)]"
            style={{ left: `calc(${pos(marker)} - 4px)` }}
          />
        ) : null}
        <input
          type="range"
          className="slider relative z-[2]"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          aria-label={label}
        />
      </div>
    </div>
  );
}

export default function AdvisorPage() {
  const { data: meta, error } = useApi<Meta>("/api/meta");
  const { data: analysis } = useApi<Analysis>("/api/analysis");
  const [mat, setMat] = useState<Dict>(TYPICAL);
  const [params, setParams] = useState<Dict | null>(null);
  const [pred, setPred] = useState<Prediction | null>(null);
  const [opt, setOpt] = useState<Advice | null>(null);
  const [sim, setSim] = useState<{ runs: SimResult[]; mean: SimResult } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (meta && !params) setParams(Object.fromEntries(meta.parameters.map((p) => [p.key, p.nominal])));
  }, [meta, params]);

  const body = useMemo(() => {
    if (!params) return null;
    const { mgst_ssa, ambient_rh, ...rm } = mat;
    return { rm, mgst_ssa, ambient_rh, params };
  }, [mat, params]);

  useEffect(() => {
    if (!body) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      postJSON<Prediction>("/api/predict", body).then(setPred).catch(() => null);
    }, 150);
    setSim(null);
  }, [body]);

  if (error) return <ErrorBox error={error} />;
  if (!meta || !params) return <Loading label="Loading recipe advisor…" />;
  const win = Object.fromEntries((analysis?.fingerprint.parameters ?? []).map((w) => [w.key, w]));
  const thr = meta.golden.threshold;
  const recipe: Dict | null = opt ? { ...opt.recipe.lots[0], ...opt.recipe.stage2 } : null;

  const optimize = () => {
    if (!body) return;
    setBusy("opt");
    postJSON<Advice>("/api/optimize", body)
      .then(setOpt)
      .finally(() => setBusy(null));
  };
  const validate = async () => {
    if (!body) return;
    setBusy("sim");
    const runs: SimResult[] = [];
    for (let i = 0; i < 5; i++) runs.push(await postJSON<SimResult>("/api/simulate", { ...body, seed: 1000 + i * 7919 }));
    const avg = (f: (r: SimResult) => number) => runs.reduce((s, r) => s + f(r), 0) / runs.length;
    const mean: SimResult = {
      gbi: avg((r) => r.gbi),
      rft: runs.every((r) => r.rft),
      cqa: Object.fromEntries(meta.cqas.map((q) => [q.key, avg((r) => r.cqa[q.key])])),
      kpi: Object.fromEntries(meta.kpis.map((q) => [q.key, avg((r) => r.kpi[q.key])])),
    };
    setSim({ runs, mean });
    setBusy(null);
  };
  const setP = (k: string, v: number) => {
    setParams({ ...params, [k]: v });
  };

  const paramRow = (p: Parameter) => (
    <Slider
      key={p.key}
      label={p.label}
      unit={p.unit}
      value={params[p.key]}
      min={p.min}
      max={p.max}
      step={p.step}
      decimals={p.decimals}
      onChange={(v) => setP(p.key, v)}
      band={win[p.key] ? [win[p.key].golden.p05, win[p.key].golden.p95] : null}
      marker={p.nominal}
      rec={recipe ? recipe[p.key] : null}
    />
  );

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Recipe advisor — what-if studio"
        sub="Pick the raw materials you actually received, explore the 10 tunable parameters and let the optimiser find the recipe that reaches the golden batch for exactly these materials. Validate any recipe on the digital twin."
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="card p-4 xl:col-span-3">
          <div className="mb-1 text-[14px] font-bold">1 · Raw materials & environment</div>
          <div className="mb-3 text-[11px] text-[var(--color-muted)]">Supplier CoA / incoming QC of the lots to be used</div>
          <div className="mb-3 grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-2)] px-2 py-1.5 text-left hover:border-[var(--color-axis)]"
                onClick={() => {
                  setMat({ ...TYPICAL, ...p.v } as Dict);
                  setOpt(null);
                }}
              >
                <div className="text-[11.5px] font-semibold">{p.label}</div>
                <div className="text-[10px] text-[var(--color-muted)]">{p.sub}</div>
              </button>
            ))}
          </div>
          {[...meta.materials, ...meta.environment].map((m) => (
            <Slider
              key={m.key}
              label={m.label}
              unit={m.unit}
              value={mat[m.key]}
              min={m.key === "ambient_rh" ? 20 : m.spec_min}
              max={m.key === "ambient_rh" ? 85 : m.spec_max}
              step={m.decimals >= 2 ? 0.01 : 0.1}
              decimals={m.decimals}
              onChange={(v) => {
                setMat({ ...mat, [m.key]: v });
                setOpt(null);
              }}
            />
          ))}
        </div>

        <div className="card p-4 xl:col-span-5">
          <div className="mb-1 flex items-center justify-between">
            <div className="text-[14px] font-bold">2 · Process recipe</div>
            <div className="flex gap-1.5">
              <button className="btn !py-1 !text-[11.5px]" onClick={() => setParams(Object.fromEntries(meta.parameters.map((p) => [p.key, p.nominal])))}>
                <RotateCcw size={12} /> MBR v1.1
              </button>
              <button className="btn !py-1 !text-[11.5px]" onClick={() => setParams({ ...meta.golden.recipe })}>
                Golden recipe
              </button>
            </div>
          </div>
          <div className="mb-2 text-[11px] text-[var(--color-muted)]">
            Gold band = golden operating window (P5–P95 of golden batches) · ▲ = master batch record setpoint
          </div>
          <div className="mb-1 mt-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">Stage 1 · granulation & drying (each sub-lot)</div>
          {meta.parameters.filter((p) => p.stage === "S1").map(paramRow)}
          <div className="mb-1 mt-3 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">Stage 2 · blending & compression</div>
          {meta.parameters.filter((p) => p.stage === "S2").map(paramRow)}
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn btn-gold" onClick={optimize} disabled={busy !== null}>
              {busy === "opt" ? <LoaderCircle size={14} className="spin" style={{ animationDuration: "0.9s" }} /> : <Sparkles size={14} />}
              Optimise for these materials
            </button>
            {recipe ? (
              <button
                className="btn"
                onClick={() => {
                  setParams(Object.fromEntries(meta.parameters.map((p) => [p.key, recipe[p.key]])));
                  setOpt(null);
                }}
              >
                Apply recommended recipe
              </button>
            ) : null}
            <button className="btn" onClick={validate} disabled={busy !== null}>
              {busy === "sim" ? <LoaderCircle size={14} className="spin" style={{ animationDuration: "0.9s" }} /> : <FlaskConical size={14} />}
              Validate on digital twin ×5
            </button>
          </div>
          {opt ? (
            <div className="mt-4 rounded-xl border border-[var(--color-gold)]/40 bg-[var(--color-gold)]/[0.07] p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--color-gold-2)]">
                <Bot size={15} /> {opt.tweaks.length ? `${opt.tweaks.length} tweaks → predicted GBI ${fmt(opt.recommended.gbi_soft, 1)} (${signed(opt.gain, 1)})` : "Current recipe is already optimal for these materials"}
              </div>
              <ul className="space-y-1 text-[12px] text-[var(--color-ink-2)]">
                {opt.tweaks.map((t) => (
                  <li key={t.key}>
                    • {t.rationale} <span className="text-[var(--color-good)]">({signed(t.impact_gbi, 1)})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="card p-4 xl:col-span-4">
          <div className="mb-1 text-[14px] font-bold">3 · Predicted outcome</div>
          <div className="mb-2 text-[11px] text-[var(--color-muted)]">Hierarchical model: sub-lot IPC → batch CQAs, with 95% intervals</div>
          <div className="grid grid-cols-[auto_1fr] items-center gap-3">
            <Gauge value={pred ? pred.gbi_soft : null} ghost={opt?.tweaks.length ? opt.recommended.gbi_soft : null} threshold={thr} label="predicted GBI" size={170} />
            <div className="space-y-1.5 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--color-ink-2)]">P(all in spec)</span>
                <span className="tnum font-semibold">{pct(pred?.p_in_spec ?? null, 1)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--color-ink-2)]">Golden threshold</span>
                <span className="tnum font-semibold text-[var(--color-gold-2)]">{fmt(thr, 1)}</span>
              </div>
              <div className="flex justify-between">
                <span className="flex items-center gap-1 text-[var(--color-ink-2)]">
                  <ShieldCheck size={13} /> Experience
                </span>
                <span className={`tnum font-semibold ${pred && pred.support > 1.2 ? "text-[var(--color-warning)]" : ""}`}>
                  {pred ? `${fmt(pred.support, 2)}× (${pred.support <= 1 ? "inside" : pred.support <= 1.2 ? "edge" : "outside"})` : "—"}
                </span>
              </div>
              {sim ? (
                <div className={`rounded-lg px-2.5 py-1.5 ${sim.mean.rft ? "bg-[var(--color-good)]/10" : "bg-[var(--color-critical)]/10"}`}>
                  <div className="text-[11px] text-[var(--color-muted)]">Digital twin, 5 replicates</div>
                  <div className="tnum font-bold">
                    GBI {fmt(sim.mean.gbi, 1)}{" "}
                    <span className="font-normal text-[var(--color-muted)]">
                      ({fmt(Math.min(...sim.runs.map((r) => r.gbi)), 1)}–{fmt(Math.max(...sim.runs.map((r) => r.gbi)), 1)})
                    </span>
                  </div>
                  <div className="text-[11px]">{sim.runs.filter((r) => r.rft).length}/5 right first time</div>
                </div>
              ) : null}
            </div>
          </div>
          <div className="mt-3 space-y-0.5">
            {meta.cqas.map((q) => {
              const p = pred?.cqa[q.key];
              const r = opt?.tweaks.length ? opt.recommended.cqa[q.key] : null;
              return (
                <div key={q.key} className="grid grid-cols-[118px_1fr_64px] items-center gap-2">
                  <div className="truncate text-[11.5px] text-[var(--color-ink-2)]" title={q.method}>
                    {q.label}
                  </div>
                  <Bullet q={q} value={p ? p.value : null} lo={p?.lo} hi={p?.hi} alt={r ? r.value : null} measured={sim ? sim.mean.cqa[q.key] : null} />
                  <div className="tnum text-right text-[11.5px] font-semibold">{p ? fmt(p.value, q.decimals) : "—"}</div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[10.5px] text-[var(--color-muted)]">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-[var(--color-s1)]" /> predicted ± 95%
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rotate-45" style={{ background: GOLD }} /> optimised recipe
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 bg-[var(--color-ink)]" /> digital twin
            </span>
          </div>
          {pred && pred.support > 1.2 ? (
            <div className="mt-3 flex items-start gap-1.5 text-[11.5px] text-[var(--color-warning)]">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" />
              This combination is outside the model&apos;s historical experience — treat predictions with care (the optimiser will not
              recommend such recipes).
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
