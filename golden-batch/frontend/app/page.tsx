"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useApi } from "@/lib/api";
import { useLive } from "@/lib/live";
import type { Analysis, Envelopes, Meta } from "@/lib/types";
import PlantDiagram from "@/components/plant/PlantDiagram";
import TopBar from "@/components/live/TopBar";
import AdvisorPanel from "@/components/live/AdvisorPanel";
import UnitFocus from "@/components/live/UnitFocus";
import Genealogy from "@/components/live/Genealogy";
import RecipePanel from "@/components/live/RecipePanel";
import { EventLog, SessionHistory } from "@/components/live/EventLog";
import { Loading } from "@/components/ui/Bits";

export default function ControlRoom() {
  const live = useLive();
  const { data: meta } = useApi<Meta>("/api/meta");
  const { data: envelopes } = useApi<Envelopes>("/api/envelopes");
  const { data: analysis } = useApi<Analysis>("/api/analysis");
  const [unit, setUnit] = useState<string>("GRAN");
  const [follow, setFollow] = useState(true);
  const [toast, setToast] = useState<{ id: number; kind: string; message: string } | null>(null);

  // follow the most interesting running unit unless the user picked one
  const st = live.state;
  useEffect(() => {
    if (!follow || !st) return;
    const priority = ["FBD", "GRAN", "MILL", "BLEND", "PRESS", "QC", "RM"];
    const runningUnits = priority.filter((u) => st.units[u]?.status === "running");
    if (runningUnits.length && !runningUnits.includes(unit)) setUnit(runningUnits[0]);
    else if (!runningUnits.length && st.batch.status === "complete") setUnit("QC");
  }, [st, follow, unit]);

  const [seenToast, setSeenToast] = useState(0);
  useEffect(() => {
    if (live.toast && live.toast.id !== seenToast) {
      setSeenToast(live.toast.id);
      setToast(live.toast);
    }
  }, [live.toast, seenToast]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  if (!meta || !st) {
    return <Loading label={live.connected ? "Loading control room…" : "Connecting to the plant (is the backend running on :8000?)…"} />;
  }

  return (
    <div className="mx-auto flex max-w-[1680px] flex-col gap-4">
      <TopBar state={st} connected={live.connected} lapse={live.tick?.lapse ?? 1} send={live.send} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
          <div className="card p-3">
            <div className="mb-1 flex items-center justify-between px-1">
              <div>
                <div className="text-[14px] font-bold">Process flow — live digital twin</div>
                <div className="text-[11px] text-[var(--color-muted)]">Click a unit to inspect its IIoT signals against the golden batch</div>
              </div>
              <label className="flex items-center gap-2 text-[11.5px] text-[var(--color-ink-2)]">
                <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> follow active unit
              </label>
            </div>
            <PlantDiagram
              state={st}
              selected={unit}
              onSelect={(u) => {
                setFollow(false);
                setUnit(u);
              }}
            />
          </div>
          <UnitFocus
            meta={meta}
            analysis={analysis}
            envelopes={envelopes}
            state={st}
            samples={live.samples}
            unit={unit}
            onUnit={(u) => {
              setFollow(false);
              setUnit(u);
            }}
          />
          <Genealogy state={st} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-4">
          <AdvisorPanel meta={meta} state={st} advice={live.advice} send={live.send} />
          <RecipePanel meta={meta} analysis={analysis} state={st} send={live.send} />
          <SessionHistory history={st.history} threshold={st.golden_threshold} />
        </div>
      </div>
      <EventLog events={live.events} state={st} />
      {toast ? (
        <div
          className={`fade-in fixed bottom-5 right-5 z-50 flex max-w-md items-start gap-3 rounded-xl border px-4 py-3 text-[12.5px] shadow-2xl ${
            toast.kind === "error" ? "border-[var(--color-critical)]/60 bg-[#2a1216]" : "border-[var(--color-axis)] bg-[#0f1524]"
          }`}
        >
          <div className="min-w-0 flex-1">{toast.message}</div>
          <button onClick={() => setToast(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
