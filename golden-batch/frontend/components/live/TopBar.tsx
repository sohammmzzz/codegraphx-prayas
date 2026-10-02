"use client";

import { useState } from "react";
import { ChevronDown, FastForward, Pause, Play, Plus, Repeat, Zap } from "lucide-react";
import type { LiveState } from "@/lib/types";
import { clock, minutes } from "@/lib/format";

const SCENARIOS: [string, string][] = [
  ["normal", "Routine raw materials"],
  ["wet_api_lot", "Wet API lot"],
  ["coarse_api_lot", "Coarse API lot"],
  ["wet_mcc_lot", "Wet MCC lot"],
  ["high_ssa_mgst", "High-SSA Mg stearate"],
  ["humid_weather", "Humid monsoon day"],
];

const DISTURBANCES: [string, string, string][] = [
  ["nozzle_clog", "Spray nozzle blockage", "Granulator"],
  ["heater_fault", "Dryer heater degradation", "Fluid-bed dryer"],
  ["fan_degradation", "Dryer fan degradation", "Fluid-bed dryer"],
  ["punch_wear", "Punch tooling wear", "Tablet press"],
  ["humid_weather", "Humid weather front", "Environment"],
  ["wet_api_lot", "Wet API lot received", "Raw materials (pending sub-lots)"],
  ["coarse_api_lot", "Coarse API lot received", "Raw materials (pending sub-lots)"],
  ["wet_mcc_lot", "Wet MCC lot received", "Raw materials (pending sub-lots)"],
  ["high_ssa_mgst", "High-SSA Mg stearate lot", "Raw materials (before blending)"],
];

function Menu({
  label,
  icon,
  items,
  onPick,
  tone = "btn",
}: {
  label: string;
  icon: React.ReactNode;
  items: { key: string; label: string; sub?: string }[];
  onPick: (k: string) => void;
  tone?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onMouseLeave={() => setOpen(false)}>
      <button className={tone} onClick={() => setOpen((o) => !o)}>
        {icon}
        {label}
        <ChevronDown size={14} />
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-64 rounded-xl border border-[var(--color-axis)] bg-[#0f1524] p-1 shadow-2xl">
          {items.map((it) => (
            <button
              key={it.key}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-[var(--color-surface-2)]"
              onClick={() => {
                setOpen(false);
                onPick(it.key);
              }}
            >
              <div className="text-[12.5px] font-semibold text-[var(--color-ink)]">{it.label}</div>
              {it.sub ? <div className="text-[11px] text-[var(--color-muted)]">{it.sub}</div> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function TopBar({
  state,
  connected,
  lapse,
  send,
}: {
  state: LiveState;
  connected: boolean;
  lapse: number;
  send: (m: Record<string, unknown>) => void;
}) {
  const b = state.batch;
  const s = state.settings;
  return (
    <div className="card flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--color-muted)]">Batch in production</div>
        <div className="flex items-center gap-2">
          <span className="tnum text-xl font-bold tracking-tight">{b.batch_no}</span>
          <span className={`chip ${b.status === "complete" ? "" : ""}`}>
            <span
              className={`inline-block h-2 w-2 rounded-full ${b.status === "running" && !s.paused ? "blink" : ""}`}
              style={{ background: b.status === "complete" ? "#7d879c" : s.paused ? "#fab219" : "#0ca30c" }}
            />
            {b.status === "complete" ? "Complete" : s.paused ? "Paused" : "Running"}
          </span>
          <span className="chip">{b.scenario}</span>
        </div>
      </div>
      <div className="hidden h-10 w-px bg-[var(--color-line)] sm:block" />
      <div className="text-[12px]">
        <div className="text-[var(--color-muted)]">Plant clock</div>
        <div className="tnum font-semibold">{clock(b.clock)}</div>
      </div>
      <div className="text-[12px]">
        <div className="text-[var(--color-muted)]">Batch time</div>
        <div className="tnum font-semibold">{minutes(b.t)}</div>
      </div>
      <div className="text-[12px]">
        <div className="text-[var(--color-muted)]">Process air</div>
        <div className="tnum font-semibold">{b.env.ambient_rh.toFixed(0)} %RH</div>
      </div>
      {lapse > 1 ? (
        <span className="chip" title="Only the press / QC lab are busy — time-lapse">
          <FastForward size={12} /> {lapse}× time-lapse
        </span>
      ) : null}
      {!connected ? <span className="chip text-[var(--color-warning)]">Reconnecting…</span> : null}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => send({ cmd: s.paused ? "resume" : "pause" })} aria-label={s.paused ? "Resume" : "Pause"}>
          {s.paused ? <Play size={14} /> : <Pause size={14} />}
          {s.paused ? "Resume" : "Pause"}
        </button>
        <div className="flex overflow-hidden rounded-[9px] border border-[var(--color-axis)]">
          {s.speeds.map((sp) => (
            <button
              key={sp}
              onClick={() => send({ cmd: "speed", value: sp })}
              className={`tnum px-2.5 py-1.5 text-[12px] font-semibold ${
                sp === s.speed ? "bg-[var(--color-s1)] text-white" : "bg-[var(--color-surface-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-3)]"
              }`}
            >
              {sp}×
            </button>
          ))}
        </div>
        <button
          className="btn"
          onClick={() => send({ cmd: "continuous", value: !s.continuous })}
          title="Start the next batch automatically when one finishes"
        >
          <Repeat size={14} className={s.continuous ? "text-[var(--color-good)]" : "text-[var(--color-muted)]"} />
          Auto-next
        </button>
        <Menu
          label="Disturbance"
          icon={<Zap size={14} className="text-[var(--color-warning)]" />}
          items={DISTURBANCES.map(([k, l, sub]) => ({ key: k, label: l, sub }))}
          onPick={(k) => send({ cmd: "inject", kind: k })}
        />
        <Menu
          label="New batch"
          icon={<Plus size={14} />}
          items={SCENARIOS.map(([k, l]) => ({ key: k, label: l }))}
          onPick={(k) => send({ cmd: "new_batch", scenario: k })}
        />
      </div>
    </div>
  );
}
