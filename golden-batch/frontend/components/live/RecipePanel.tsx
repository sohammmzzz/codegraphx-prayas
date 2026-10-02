"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import type { Analysis, LiveState, Meta } from "@/lib/types";
import { LOT_COLORS, fmt } from "@/lib/format";

const PHASE_OF: Record<string, string> = {
  binder_liquid: "granulation",
  spray_rate: "granulation",
  impeller_speed: "granulation",
  wet_massing_time: "granulation",
  inlet_air_temp: "drying",
  airflow: "drying",
  blend_time: "blending",
  blender_speed: "blending",
  compression_force: "compression",
  turret_speed: "compression",
};

/** Current setpoints with latch status; editable while the phase has not started. */
export default function RecipePanel({
  meta,
  analysis,
  state,
  send,
}: {
  meta: Meta;
  analysis: Analysis | null;
  state: LiveState;
  send: (m: Record<string, unknown>) => void;
}) {
  const [edit, setEdit] = useState<Record<string, string>>({});
  const win = Object.fromEntries((analysis?.fingerprint.parameters ?? []).map((w) => [w.key, w]));
  const runStatus = (lot: string | null, phase: string) => state.runs.find((r) => r.lot === lot && r.phase === phase)?.status;

  return (
    <div className="card p-4">
      <div className="mb-2">
        <div className="text-[14px] font-bold">Recipe & setpoints</div>
        <div className="text-[11px] text-[var(--color-muted)]">Editable until the phase starts — then latched (ISA-88)</div>
      </div>
      <table className="w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-[10.5px] text-[var(--color-muted)]">
            <th className="py-1 font-medium">Parameter</th>
            <th className="py-1 text-right font-medium">Setpoint</th>
            <th className="py-1 pl-2 font-medium">Status</th>
            <th className="py-1 text-right font-medium">Golden P5–P95</th>
          </tr>
        </thead>
        <tbody>
          {meta.parameters.map((p) => {
            const phase = PHASE_OF[p.key];
            const lots = p.stage === "S1" ? meta.sublots : [null];
            const statuses = lots.map((l) => runStatus(l, phase));
            const free = statuses.some((s) => s === "pending");
            const firstFree = p.stage === "S1" ? state.lots.find((l, i) => statuses[i] === "pending") : null;
            const value =
              p.stage === "S1"
                ? (firstFree ?? state.lots[state.lots.length - 1]).recipe[p.key]
                : state.batch.recipe2[p.key];
            const w = win[p.key];
            const inWin = w ? value >= w.golden.p05 && value <= w.golden.p95 : true;
            return (
              <tr key={p.key} className="border-t border-[var(--color-line)]">
                <td className="py-1 pr-1">
                  <div className="font-semibold text-[var(--color-ink-2)]">{p.label}</div>
                  <div className="text-[10px] text-[var(--color-muted)]">{p.unit}</div>
                </td>
                <td className="py-1 text-right">
                  {free ? (
                    <input
                      className="input tnum w-[74px] !py-0.5 text-right"
                      value={edit[p.key] ?? fmt(value, p.decimals).replace(/,/g, "")}
                      onChange={(e) => setEdit({ ...edit, [p.key]: e.target.value })}
                      onBlur={() => {
                        const v = parseFloat(edit[p.key]);
                        if (Number.isFinite(v) && Math.abs(v - value) > 1e-9) send({ cmd: "set_param", key: p.key, value: v });
                        setEdit((e) => {
                          const n = { ...e };
                          delete n[p.key];
                          return n;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      }}
                      aria-label={p.label}
                    />
                  ) : (
                    <span className="tnum font-semibold">{fmt(value, p.decimals)}</span>
                  )}
                </td>
                <td className="py-1 pl-2">
                  <div className="flex items-center gap-1">
                    {lots.map((l, i) => {
                      const st = statuses[i];
                      const col = l ? LOT_COLORS[l] : "#d4a72c";
                      return (
                        <span
                          key={l ?? "s2"}
                          title={`${l ? `Sub-lot ${l}` : "Batch"}: ${st === "pending" ? "editable" : "latched"}`}
                          className="inline-flex h-4 w-4 items-center justify-center rounded"
                          style={{ background: st === "pending" ? "transparent" : col + "33", border: `1px solid ${col}` }}
                        >
                          {st === "pending" ? null : <Lock size={9} color={col} />}
                        </span>
                      );
                    })}
                  </div>
                </td>
                <td className={`tnum py-1 text-right ${inWin ? "text-[var(--color-muted)]" : "text-[var(--color-warning)]"}`}>
                  {w ? `${fmt(w.golden.p05, p.decimals)}–${fmt(w.golden.p95, p.decimals)}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
