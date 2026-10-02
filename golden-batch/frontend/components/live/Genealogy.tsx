"use client";

import { ArrowRight, FlaskConical, Lock } from "lucide-react";
import type { LiveState } from "@/lib/types";
import { LOT_COLORS, fmt } from "@/lib/format";

const STATUS: Record<string, string> = {
  pending: "Waiting",
  drying_pending: "Granulating",
  locked: "Drying / milling",
  done: "Complete",
};

export default function Genealogy({ state }: { state: LiveState }) {
  const s2 = state.batch.s2_status;
  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[14px] font-bold">Batch genealogy</div>
          <div className="text-[11px] text-[var(--color-muted)]">Raw-material lots → 3 granulation sub-lots → one batch number</div>
        </div>
      </div>
      <div className="grid grid-cols-1 items-stretch gap-2 lg:grid-cols-[1fr_1fr_1fr_auto_1.1fr]">
        {state.lots.map((l) => {
          const ipc = l.ipc_lab || l.ipc_vm;
          return (
            <div key={l.lot} className="rounded-xl border border-[var(--color-line)] bg-[var(--color-surface-2)] p-3" style={{ borderTopColor: LOT_COLORS[l.lot], borderTopWidth: 3 }}>
              <div className="flex items-center justify-between">
                <div className="text-[12.5px] font-bold">Sub-lot {l.lot}</div>
                <span className="chip !text-[10px]">{STATUS[l.status]}</span>
              </div>
              <div className="tnum mt-0.5 text-[10.5px] text-[var(--color-muted)]">{l.sublot_id}</div>
              <div className="mt-2 grid grid-cols-[34px_1fr] gap-x-2 gap-y-0.5 text-[11px]">
                <span className="text-[var(--color-muted)]">API</span>
                <span className="tnum truncate">
                  {l.ids.api_lot} <span className="text-[var(--color-muted)]">({l.ids.api_supplier.replace("Supplier ", "Sup. ")})</span>
                </span>
                <span />
                <span className="tnum text-[var(--color-ink-2)]">
                  D50 {fmt(l.rm.api_d50, 0)} µm · water {fmt(l.rm.api_moisture, 2)}%
                </span>
                <span className="text-[var(--color-muted)]">MCC</span>
                <span className="tnum truncate">
                  {l.ids.mcc_lot} <span className="text-[var(--color-ink-2)]">· LOD {fmt(l.rm.mcc_moisture, 2)}%</span>
                </span>
                <span className="text-[var(--color-muted)]">PVP</span>
                <span className="tnum truncate">
                  {l.ids.pvp_lot} <span className="text-[var(--color-ink-2)]">· K {fmt(l.rm.pvp_k_value, 1)}</span>
                </span>
              </div>
              <div className="mt-2 border-t border-[var(--color-line)] pt-2 text-[11px]">
                {ipc ? (
                  <>
                    <div className="mb-0.5 flex items-center gap-1 text-[10.5px] font-semibold text-[var(--color-ink-2)]">
                      {l.ipc_lab ? (
                        <>
                          <FlaskConical size={11} /> Lab IPC
                        </>
                      ) : (
                        <span className="text-[var(--color-ai)]">IIoT soft sensor · lab in {fmt(l.lab_eta, 0)} min</span>
                      )}
                    </div>
                    <div className="tnum grid grid-cols-2 gap-x-2">
                      <span>LOD {fmt(ipc.granule_lod, 2)}%</span>
                      <span>D50 {fmt(ipc.granule_d50, 0)} µm</span>
                      <span>Fines {fmt(ipc.fines_pct, 1)}%</span>
                      <span>API RSD {fmt(ipc.granule_api_rsd, 2)}%</span>
                    </div>
                  </>
                ) : (
                  <span className="text-[var(--color-muted)]">IPC pending</span>
                )}
              </div>
            </div>
          );
        })}
        <div className="hidden items-center justify-center lg:flex">
          <ArrowRight className="text-[var(--color-gold)]" />
        </div>
        <div className="rounded-xl border border-[var(--color-gold)]/40 bg-[var(--color-gold)]/[0.06] p-3">
          <div className="flex items-center justify-between">
            <div className="tnum text-[12px] font-bold text-[var(--color-gold-2)]">{state.batch.batch_no}</div>
            <span className="chip !text-[10px]">
              {s2 === "pending" ? "Awaiting sub-lots" : s2 === "press_pending" ? "Blending" : s2 === "locked" ? "Compressing" : "QC / done"}
            </span>
          </div>
          <div className="mt-2 space-y-0.5 text-[11px]">
            <div className="flex justify-between">
              <span className="text-[var(--color-muted)]">Mg stearate</span>
              <span className="tnum">
                {state.batch.mgst.lot_id} · {fmt(state.batch.mgst.mgst_ssa, 1)} m²/g
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-muted)]">Process air</span>
              <span className="tnum">{fmt(state.batch.env.ambient_rh, 0)} %RH</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-muted)]">AI tweaks applied</span>
              <span className="tnum">{state.batch.applied_tweaks}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-muted)]">Disturbances</span>
              <span className="text-right">{state.batch.disturbances.length ? state.batch.disturbances.join(", ") : "none"}</span>
            </div>
          </div>
          {state.qc?.complete ? (
            <div className="mt-2 flex items-center gap-1 border-t border-[var(--color-line)] pt-2 text-[12px] font-bold">
              <Lock size={12} /> {state.qc.rft ? "Released" : "Rejected"} · GBI {fmt(state.qc.gbi ?? null, 1)}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
