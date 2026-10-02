"use client";

import { ArrowDownRight, ArrowUpRight, Bot, CircleCheck, LoaderCircle, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import type { Advice, LiveState, Meta } from "@/lib/types";
import { fmt, pct, signed } from "@/lib/format";
import { Bullet, Gauge } from "../charts/Small";

export default function AdvisorPanel({
  meta,
  state,
  advice,
  send,
}: {
  meta: Meta;
  state: LiveState;
  advice: Advice | null;
  send: (m: Record<string, unknown>) => void;
}) {
  const pred = state.prediction;
  const s = state.settings;
  const current = advice?.batch_no === state.batch.batch_no ? advice : null;
  const tweaks = current?.tweaks ?? [];
  const rec = tweaks.length ? current?.recommended : null;
  const thr = state.golden_threshold;
  const done = state.batch.status === "complete";
  const qc = state.qc;

  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-ai)]/15">
            <Bot size={18} className="text-[var(--color-ai)]" />
          </div>
          <div>
            <div className="text-[14px] font-bold">Golden Batch Advisor</div>
            <div className="text-[11px] text-[var(--color-muted)]">ML prediction + recipe optimisation</div>
          </div>
        </div>
        <button
          onClick={() => send({ cmd: "autopilot", value: !s.autopilot })}
          className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-bold transition ${
            s.autopilot ? "glow-gold border-[var(--color-gold)] bg-[var(--color-gold)]/15 text-[var(--color-gold-2)]" : "border-[var(--color-axis)] text-[var(--color-ink-2)]"
          }`}
          aria-pressed={s.autopilot}
        >
          <span className={`relative inline-block h-4 w-7 rounded-full ${s.autopilot ? "bg-[var(--color-gold)]" : "bg-[var(--color-axis)]"}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${s.autopilot ? "left-3.5" : "left-0.5"}`} />
          </span>
          Autopilot
        </button>
      </div>

      <div className="grid grid-cols-[auto_1fr] items-center gap-3">
        <Gauge
          value={done && qc?.gbi !== undefined ? qc.gbi : pred ? pred.gbi_soft : null}
          ghost={rec ? rec.gbi_soft : null}
          threshold={thr}
          label={done ? "final GBI" : "predicted GBI"}
          size={168}
        />
        <div className="space-y-2 text-[12px]">
          {done ? (
            <div className={`rounded-lg px-3 py-2 font-semibold ${qc?.rft ? "bg-[var(--color-good)]/12 text-[var(--color-good)]" : "bg-[var(--color-critical)]/12 text-[var(--color-critical)]"}`}>
              {qc?.golden ? "★ Golden-class batch" : qc?.rft ? "Released — right first time" : "Rejected — out of spec"}
            </div>
          ) : rec ? (
            <div className="rounded-lg border border-[var(--color-gold)]/40 bg-[var(--color-gold)]/10 px-3 py-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--color-gold-2)]">
                <Sparkles size={14} /> {fmt(rec.gbi_soft, 1)} with {tweaks.length} tweak{tweaks.length > 1 ? "s" : ""}
              </div>
              <div className="text-[11px] text-[var(--color-ink-2)]">
                {signed(rec.gbi_soft - (pred?.gbi_soft ?? 0), 1)} GBI vs current recipe
              </div>
            </div>
          ) : !current ? (
            <div className="flex items-center gap-1.5 rounded-lg bg-[var(--color-surface-2)] px-3 py-2 font-semibold text-[var(--color-ink-2)]">
              <LoaderCircle size={14} className="spin text-[var(--color-ai)]" style={{ animationDuration: "0.9s" }} /> Advisor thinking…
            </div>
          ) : (
            <div className="flex items-center gap-1.5 rounded-lg bg-[var(--color-good)]/10 px-3 py-2 font-semibold text-[var(--color-good)]">
              <CircleCheck size={14} /> Recipe already optimal
            </div>
          )}
          <div className="flex items-center justify-between text-[var(--color-ink-2)]">
            <span>P(all CQAs in spec)</span>
            <span className="tnum font-semibold text-[var(--color-ink)]">{pct(pred?.p_in_spec ?? null, 1)}</span>
          </div>
          <div className="flex items-center justify-between text-[var(--color-ink-2)]">
            <span>Golden threshold</span>
            <span className="tnum font-semibold text-[var(--color-gold-2)]">{fmt(thr, 1)}</span>
          </div>
          <div className="flex items-center justify-between text-[var(--color-ink-2)]">
            <span className="flex items-center gap-1">
              <ShieldCheck size={13} /> Model experience
            </span>
            <span className={`tnum font-semibold ${pred && pred.support > 1.2 ? "text-[var(--color-warning)]" : "text-[var(--color-ink)]"}`}>
              {pred ? (pred.support <= 1 ? "inside" : pred.support <= 1.2 ? "edge" : "outside") : "—"}
            </span>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <div className="card-title">Critical quality attributes</div>
          <div className="flex items-center gap-3 text-[10.5px] text-[var(--color-muted)]">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-[var(--color-s1)]" /> predicted
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rotate-45 bg-[var(--color-gold)]" /> with tweaks
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 bg-[var(--color-ink)]" /> measured
            </span>
          </div>
        </div>
        <div className="space-y-0.5">
          {meta.cqas.map((q) => {
            const p = pred?.cqa[q.key];
            const measured = qc?.cqa?.[q.key];
            const r = rec?.cqa[q.key];
            return (
              <div key={q.key} className="grid grid-cols-[112px_1fr_62px] items-center gap-2">
                <div className="truncate text-[11.5px] text-[var(--color-ink-2)]" title={`${q.label} — ${q.method}`}>
                  {q.label}
                </div>
                <Bullet q={q} value={p ? p.value : null} lo={p?.lo} hi={p?.hi} alt={r ? r.value : null} measured={measured ?? null} />
                <div className="tnum text-right text-[11.5px] font-semibold">
                  {measured !== undefined ? fmt(measured, q.decimals) : p ? fmt(p.value, q.decimals) : "—"}
                  <span className="ml-0.5 font-normal text-[var(--color-muted)]">{q.unit.length < 4 ? q.unit : ""}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <div className="card-title flex items-center gap-1.5">
            Suggested tweaks
            {s.optimizing ? <LoaderCircle size={13} className="spin text-[var(--color-ai)]" style={{ animationDuration: "0.9s" }} /> : null}
          </div>
          {tweaks.length ? (
            <button className="btn btn-gold !py-1 !text-[12px]" onClick={() => send({ cmd: "apply_tweaks" })}>
              <Sparkles size={13} /> Apply all
            </button>
          ) : null}
        </div>
        {done ? (
          <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-[12px] text-[var(--color-ink-2)]">
            Batch finished. {state.settings.continuous ? "Next batch starts shortly." : "Start a new batch from the toolbar."}
          </div>
        ) : !current ? (
          <div className="flex items-center gap-2 rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-[12px] text-[var(--color-ink-2)]">
            <LoaderCircle size={13} className="spin text-[var(--color-ai)]" style={{ animationDuration: "0.9s" }} />
            Optimising the recipe for this batch&apos;s raw materials…
          </div>
        ) : tweaks.length === 0 ? (
          <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2 text-[12px] text-[var(--color-ink-2)]">
            {current.status === "locked"
              ? "All setpoints are latched — nothing left to tune for this batch."
              : "No change needed: the remaining recipe is already predicted to be optimal for these raw materials."}
          </div>
        ) : (
          <div className="space-y-2">
            {tweaks.map((tw) => {
              const p = meta.parameters.find((x) => x.key === tw.key);
              const d = p?.decimals ?? 1;
              const up = tw.delta > 0;
              return (
                <div key={tw.key} className="fade-in rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-2)] p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold">{tw.label}</div>
                      <div className="text-[10.5px] text-[var(--color-muted)]">{tw.scope}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="tnum flex items-center gap-1 text-[12.5px] font-bold">
                        <span className="text-[var(--color-muted)]">{fmt(tw.current, d)}</span>
                        {up ? <ArrowUpRight size={14} className="text-[var(--color-gold)]" /> : <ArrowDownRight size={14} className="text-[var(--color-gold)]" />}
                        <span className="text-[var(--color-gold-2)]">{fmt(tw.recommended, d)}</span>
                        <span className="text-[10.5px] font-normal text-[var(--color-muted)]">{tw.unit}</span>
                      </div>
                      <div className="tnum text-[10.5px] text-[var(--color-good)]">{signed(tw.impact_gbi, 1)} GBI</div>
                    </div>
                  </div>
                  {tw.effects.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {tw.effects.slice(0, 3).map((e) => (
                        <span key={e.cqa} className={`chip !text-[10px] ${e.delta_d > 0 ? "" : "opacity-70"}`}>
                          {e.delta_d > 0 ? "▲" : "▼"} {e.label} {fmt(e.from, 2)}→{fmt(e.to, 2)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-1.5 flex justify-end">
                    <button className="btn !py-0.5 !text-[11.5px]" onClick={() => send({ cmd: "apply_tweaks", keys: [tw.key] })}>
                      Apply
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {pred && pred.support > 1.2 ? (
          <div className="mt-2 flex items-start gap-1.5 text-[11px] text-[var(--color-warning)]">
            <TriangleAlert size={13} className="mt-0.5 shrink-0" /> Current settings are outside the model&apos;s historical experience —
            predictions are less certain.
          </div>
        ) : null}
      </div>
    </div>
  );
}
