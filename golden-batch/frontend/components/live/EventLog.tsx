"use client";

import { Bot, CircleCheck, CircleX, Info, Siren, TriangleAlert } from "lucide-react";
import type { HistoryItem, LiveEvent, LiveState } from "@/lib/types";
import { fmt } from "@/lib/format";

const ICON = {
  info: { icon: Info, color: "#7d879c" },
  warning: { icon: TriangleAlert, color: "#fab219" },
  alarm: { icon: Siren, color: "#d03b3b" },
  success: { icon: CircleCheck, color: "#0ca30c" },
  ai: { icon: Bot, color: "#9085e9" },
};

export function EventLog({ events, state }: { events: LiveEvent[]; state: LiveState }) {
  const active = state.alarms.filter((a) => a.active);
  return (
    <div className="card flex min-h-0 flex-col p-4">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[14px] font-bold">Event & alarm log</div>
          <div className="text-[11px] text-[var(--color-muted)]">MES, equipment, soft sensor, QC and advisor events</div>
        </div>
        <span className={`chip ${active.length ? "!border-[var(--color-warning)]/60 !text-[var(--color-warning)]" : ""}`}>
          <TriangleAlert size={12} /> {active.length} active alarm{active.length === 1 ? "" : "s"}
        </span>
      </div>
      <div className="max-h-[340px] space-y-1 overflow-y-auto pr-1">
        {events.map((e, i) => {
          const I = ICON[e.level] || ICON.info;
          const Icon = I.icon;
          return (
            <div key={`${e.clock}-${i}-${e.message.slice(0, 16)}`} className="flex gap-2 rounded-lg px-1.5 py-1 text-[11.5px] hover:bg-[var(--color-surface-2)]">
              <Icon size={14} color={I.color} className="mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-[var(--color-ink)]">{e.message}</div>
                <div className="tnum text-[10px] text-[var(--color-muted)]">
                  {new Date(e.clock).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · {e.source}
                  {e.batch_no ? ` · ${e.batch_no}` : ""}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SessionHistory({ history, threshold }: { history: HistoryItem[]; threshold: number }) {
  return (
    <div className="card p-4">
      <div className="mb-2">
        <div className="text-[14px] font-bold">This session&apos;s batches</div>
        <div className="text-[11px] text-[var(--color-muted)]">Final Golden Batch Index · with or without the advisor</div>
      </div>
      {history.length === 0 ? (
        <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-3 text-[12px] text-[var(--color-muted)]">
          Completed live batches appear here. Try one batch with Autopilot off and one with it on.
        </div>
      ) : (
        <div className="space-y-1.5">
          {history.slice(0, 10).map((h) => (
            <div key={h.batch_no} className="grid grid-cols-[110px_1fr_48px] items-center gap-2 text-[11.5px]">
              <div>
                <div className="tnum font-semibold">{h.batch_no}</div>
                <div className="truncate text-[10px] text-[var(--color-muted)]" title={h.scenario}>
                  {h.scenario}
                </div>
              </div>
              <div className="relative h-5 rounded bg-[var(--color-surface-2)]">
                <div
                  className="absolute inset-y-0 left-0 rounded"
                  style={{
                    width: `${Math.max(2, h.gbi)}%`,
                    background: !h.rft ? "#d03b3b" : h.golden ? "#d4a72c" : "#3987e5",
                  }}
                />
                <div className="absolute inset-y-0 border-l border-dashed border-[var(--color-gold)]" style={{ left: `${threshold}%` }} />
                <div className="absolute inset-y-0 right-1.5 flex items-center gap-1 text-[10px] font-semibold text-[var(--color-ink)]">
                  {h.applied_tweaks > 0 ? (
                    <span className="flex items-center gap-0.5 rounded bg-[#0d1322]/70 px-1 text-[var(--color-ai)]">
                      <Bot size={10} /> {h.applied_tweaks}
                    </span>
                  ) : (
                    <span className="rounded bg-[#0d1322]/70 px-1 text-[var(--color-muted)]">manual</span>
                  )}
                </div>
              </div>
              <div className="tnum flex items-center justify-end gap-1 font-bold">
                {h.rft ? null : <CircleX size={12} color="#d03b3b" />}
                {fmt(h.gbi, 1)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
