"use client";

import Link from "next/link";
import { Activity, Boxes, BrainCircuit, Crown, FlaskConical, GitBranch, Layers, Radio, ShieldCheck, Sigma, SlidersHorizontal, Target, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { useApi } from "@/lib/api";
import type { Analysis, Meta, ModelCard } from "@/lib/types";
import { fmt, pct } from "@/lib/format";
import { PageHeader } from "@/components/ui/Bits";

function Step({ n, icon, title, children }: { n: number; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="card relative p-4">
      <div className="mb-2 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-gold)]/12 text-[var(--color-gold)]">{icon}</div>
        <div className="text-[11px] font-bold tracking-widest text-[var(--color-muted)]">STEP {n}</div>
      </div>
      <div className="mb-1 text-[14.5px] font-bold">{title}</div>
      <div className="space-y-1.5 text-[12.5px] leading-relaxed text-[var(--color-ink-2)]">{children}</div>
    </div>
  );
}

function Facet({ title, color, items }: { title: string; color: string; items: string[] }) {
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: color + "66", background: color + "0f" }}>
      <div className="mb-1.5 text-[13px] font-bold" style={{ color }}>
        {title}
      </div>
      <ul className="space-y-0.5 text-[12px] text-[var(--color-ink-2)]">
        {items.map((i) => (
          <li key={i}>• {i}</li>
        ))}
      </ul>
    </div>
  );
}

export default function Methodology() {
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: a } = useApi<Analysis>("/api/analysis");
  const { data: card } = useApi<ModelCard>("/api/model-card");
  const s = a?.summary;
  const bt = a?.backtest;

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader
        title="How the golden batch system works"
        sub="From two years of batch records to a live advisor that steers every batch towards the golden batch. The full research notes are in golden-batch/docs/RESEARCH.md."
      />

      <div className="card mb-4 p-5">
        <div className="mb-3 text-[15px] font-bold">What is a “golden batch”?</div>
        <div className="grid grid-cols-1 gap-4 text-[12.5px] leading-relaxed text-[var(--color-ink-2)] md:grid-cols-3">
          <div>
            <div className="mb-1 font-semibold text-[var(--color-ink)]">1 · The single best batch</div>
            The classic definition: the one historical batch with ideal quality, yield and cycle time, used as a reference.
            {s ? (
              <>
                {" "}
                Here: <Link className="text-[var(--color-gold-2)] hover:underline" href={`/batches/${s.reference.batch_no}`}>{s.reference.batch_no}</Link> (GBI{" "}
                {fmt(s.reference.gbi, 1)}).
              </>
            ) : null}{" "}
            Fragile — one batch carries its own luck and its own raw materials.
          </div>
          <div>
            <div className="mb-1 font-semibold text-[var(--color-ink)]">2 · The golden envelope</div>
            A statistical profile built from the <i>set</i> of best batches: windows for every raw-material attribute and parameter, and
            time-aligned sensor envelopes (median ± bands) for every phase. Batches are monitored against it with multivariate statistics
            (T², SPE).
          </div>
          <div>
            <div className="mb-1 font-semibold text-[var(--color-ink)]">3 · The adaptive golden recipe</div>
            What this system adds: a model that learns <i>why</i> batches become golden, so each new batch gets the recipe that makes it golden{" "}
            <i>for its own raw materials</i> — re-optimised as sub-lots are produced. In the backtest this beats copying the golden recipe
            {bt ? ` (${fmt(bt.advisor.mean_gbi, 1)} vs ${fmt(bt.static_golden.mean_gbi, 1)} mean GBI)` : ""}.
          </div>
        </div>
      </div>

      <div className="card mb-4 p-5">
        <div className="mb-1 text-[15px] font-bold">The three facets of the golden batch — plus the IIoT layer</div>
        <div className="mb-3 text-[12px] text-[var(--color-muted)]">ICH Q8 Quality-by-Design vocabulary: CMA + CPP → CQA</div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Facet
            title="Raw materials (CMA)"
            color="#d95926"
            items={(meta?.materials ?? []).map((m) => `${m.label} — ${m.material}`)}
          />
          <Facet
            title="Production process (CPP)"
            color="#3987e5"
            items={(meta?.parameters ?? []).map((p) => `${p.label} (${p.unit}) — ${p.stage === "S1" ? "sub-lot" : "batch"}`)}
          />
          <Facet title="Quality (CQA)" color="#0ca30c" items={(meta?.cqas ?? []).map((q) => `${q.label} — ${q.method}`)} />
        </div>
        <div className="mt-3 rounded-xl border border-[#9085e9]/40 bg-[#9085e9]/[0.07] p-3 text-[12px] text-[var(--color-ink-2)]">
          <span className="font-bold text-[#b4abf2]">IIoT, in parallel:</span>{" "}
          {(meta?.phases ?? []).map((p) => `${p.label} (${p.signals.length} signals)`).join(" · ")} — sampled every 5 s – 2 min. They
          give the golden envelopes, real-time T²/SPE monitoring and an IIoT soft sensor that estimates sub-lot IPC the moment drying ends.
        </div>
      </div>

      <div className="card mb-4 p-5">
        <div className="mb-3 text-[15px] font-bold">The process and its genealogy — 3 sub-lots → 1 batch number</div>
        <div className="grid grid-cols-1 items-center gap-2 text-center text-[12px] md:grid-cols-[1fr_auto_1.2fr_auto_1.2fr_auto_1fr]">
          <div className="rounded-xl bg-[var(--color-surface-2)] p-3">
            <Boxes className="mx-auto mb-1 text-[#d95926]" size={18} />
            <b>Raw-material lots</b>
            <div className="text-[11px] text-[var(--color-muted)]">API · MCC · PVP · MgSt with CoA attributes; lots are consumed sequentially</div>
          </div>
          <span className="text-[var(--color-muted)]">→</span>
          <div className="rounded-xl bg-[var(--color-surface-2)] p-3">
            <Layers className="mx-auto mb-1 text-[#3987e5]" size={18} />
            <b>Stage 1 × 3 sub-lots (A, B, C)</b>
            <div className="text-[11px] text-[var(--color-muted)]">high-shear granulation → fluid-bed drying → milling; pipelined across units; IPC per sub-lot</div>
          </div>
          <span className="text-[var(--color-muted)]">→</span>
          <div className="rounded-xl bg-[var(--color-surface-2)] p-3">
            <GitBranch className="mx-auto mb-1 text-[var(--color-gold)]" size={18} />
            <b>Stage 2 — one batch number</b>
            <div className="text-[11px] text-[var(--color-muted)]">lubrication blending of A+B+C → rotary compression (~690k tablets)</div>
          </div>
          <span className="text-[var(--color-muted)]">→</span>
          <div className="rounded-xl bg-[var(--color-surface-2)] p-3">
            <FlaskConical className="mx-auto mb-1 text-[#0ca30c]" size={18} />
            <b>QC release</b>
            <div className="text-[11px] text-[var(--color-muted)]">8 CQAs on the batch</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Step n={1} icon={<Workflow size={17} />} title="Data: a digital twin generates two years of plant history">
          <p>
            A semi-empirical process model (liquid-saturation granule growth, falling-rate drying, thermal degradation, lubricant
            over-mixing, Ryshkewitch-type tablet strength, USP &lt;905&gt; acceptance value) produces {s?.n_batches ?? "~600"} batches with raw-material
            variability, a DoE campaign, a recipe change, operator habits, equipment faults, seasonal humidity and punch wear.
          </p>
          <p>The ML layer never sees the equations — only what a plant records: CoAs, setpoints, IIoT, IPC and QC.</p>
        </Step>
        <Step n={2} icon={<Sigma size={17} />} title="Score every batch: the Golden Batch Index">
          <p>
            Each CQA is mapped to a Derringer–Suich desirability d ∈ [0, 1] (target-, larger- or smaller-is-better, 0 at the spec limit).
            Quality desirability D<sub>q</sub> is the weighted geometric mean (assay, dissolution and uniformity weighted ×2); yield and cycle
            time form D<sub>ops</sub>.
          </p>
          <p className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2 font-mono text-[12px] text-[var(--color-ink)]">
            GBI = 100 · D<sub>q</sub>
            <sup>0.8</sup> · D<sub>ops</sub>
            <sup>0.2</sup> &nbsp;(= 0 if any CQA is out of spec)
          </p>
        </Step>
        <Step n={3} icon={<Crown size={17} />} title="Identify the golden set and its fingerprint">
          <p>
            Golden = right first time, no recorded deviation, GBI in the top decile{s ? ` (≥ ${fmt(s.golden_threshold, 1)}, ${s.golden_count} batches)` : ""}.
            For every raw-material attribute, parameter and IPC the golden P5–P95 window is compared with the whole history
            (Kolmogorov–Smirnov separation, effect size) — the univariate “golden fingerprint”.
          </p>
        </Step>
        <Step n={4} icon={<Activity size={17} />} title="Align trajectories and build golden envelopes">
          <p>
            Phases never last equally long, so sensor data are mapped to a common maturity axis with piecewise-linear landmark registration
            (end of dry-mix, end of spray, end of wet massing, critical moisture point, drying endpoint …). Envelopes = per-point golden
            quantiles.
          </p>
        </Step>
        <Step n={5} icon={<Radio size={17} />} title="Recipe-adaptive multivariate monitoring">
          <p>
            A fixed envelope would flag every deliberate improvement. Instead the expected trajectory is predicted from the phase&apos;s
            setpoints and materials (multi-output ridge, trained on deviation-free batches); residuals are auto-scaled per maturity point and
            scored with observation-level PCA — Hotelling&apos;s T² and SPE with 99% limits (F and Box χ²). Disturbances alarm, recipe changes
            don&apos;t; contribution analysis names the signals.
          </p>
        </Step>
        <Step n={6} icon={<BrainCircuit size={17} />} title="Two-stage hierarchical quality model">
          <p>
            Mirrors the genealogy: a <b>sub-lot model</b> (materials + 6 granulation/drying CPPs → 7 IPCs, n ={" "}
            {card ? card.split.train_sublots : "~1,400"}) feeds a <b>batch model</b> (aggregated IPC incl. between-lot spread + 4 blend/press CPPs
            → 8 CQAs + yield + cycle time). Per target, PLS, quadratic ridge, gradient boosting and ARD Gaussian processes compete in 5-fold CV.
            An <b>IIoT soft sensor</b> estimates IPC from sensor signatures.
          </p>
          {card ? (
            <p>
              Chronological hold-out: GBI rank correlation {fmt(card.gbi.spearman, 2)}, R² {fmt(card.gbi.r2_released, 2)} on released batches.
            </p>
          ) : null}
        </Step>
        <Step n={7} icon={<SlidersHorizontal size={17} />} title="Prescriptive optimisation — the suggested tweaks">
          <p>
            Differential evolution over the surrogate maximises ln GBI + 0.6 ln P(all CQAs in spec), with a small penalty on change size and a
            hard penalty for leaving the model&apos;s experience (k-NN distance in standardised input space). Only phases not yet started can change
            (ISA-88 latching). Tweaks are pruned greedily until each is worth ≥ 0.6% GBI, then explained by their effect on each CQA.
          </p>
        </Step>
        <Step n={8} icon={<ShieldCheck size={17} />} title="Closed-loop validation on the digital twin">
          <p>
            Held-out batches are replayed with the advisor&apos;s recipe using the same materials, events and random draws.
            {bt
              ? ` Mean GBI ${fmt(bt.as_run.mean_gbi, 1)} → ${fmt(bt.advisor.mean_gbi, 1)}; golden-class rate ${pct(bt.as_run.golden_rate)} → ${pct(bt.advisor.golden_rate)}; ${pct(bt.improved_rate)} of batches improved.`
              : ""}
          </p>
        </Step>
      </div>

      <div className="card mt-4 p-5 text-[12.5px] leading-relaxed text-[var(--color-ink-2)]">
        <div className="mb-2 flex items-center gap-2 text-[15px] font-bold text-[var(--color-ink)]">
          <Target size={17} className="text-[var(--color-gold)]" /> Taking it to a real plant
        </div>
        <ul className="list-disc space-y-1 pl-5">
          <li>Replace the simulator with exports from the MES/LIMS (batch genealogy, setpoints, IPC, QC) and the historian (IIoT tags) — the CSV schemas in backend/data are the contract.</li>
          <li>Keep the chronological validation and re-train on a schedule; track drift of raw materials and the applicability-domain score.</li>
          <li>Start in advisory mode (operators accept tweaks) and validate the change-control path before any closed-loop use in GMP.</li>
          <li>Desirability weights and the golden quantile are business decisions — tune them with QA and production.</li>
        </ul>
      </div>
    </div>
  );
}
