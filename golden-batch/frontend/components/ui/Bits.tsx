"use client";

import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex h-[60vh] items-center justify-center gap-3 text-[13px] text-[var(--color-muted)]">
      <LoaderCircle size={18} className="spin" style={{ animationDuration: "0.9s" }} />
      {label}
    </div>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return (
    <div className="card m-6 border-[var(--color-critical)]/50 p-5 text-[13px]">
      <div className="mb-1 font-semibold text-[var(--color-critical)]">Could not reach the Golden Batch API</div>
      <div className="text-[var(--color-ink-2)]">{error}</div>
      <div className="mt-2 text-[var(--color-muted)]">
        Start the backend with <code className="rounded bg-[var(--color-surface-2)] px-1">uvicorn app.main:app --port 8000</code> in{" "}
        <code className="rounded bg-[var(--color-surface-2)] px-1">golden-batch/backend</code>.
      </div>
    </div>
  );
}

export function PageHeader({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-bold tracking-tight">{title}</h1>
        {sub ? <div className="mt-0.5 max-w-3xl text-[13px] text-[var(--color-ink-2)]">{sub}</div> : null}
      </div>
      {right}
    </div>
  );
}

export function Section({ title, sub, children, right }: { title: string; sub?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[14px] font-bold">{title}</div>
          {sub ? <div className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">{sub}</div> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="card px-4 py-3">
      <div className="text-[11.5px] text-[var(--color-muted)]">{label}</div>
      <div className="mt-0.5 text-[24px] font-bold leading-tight" style={{ color: tone }}>
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-[11px] text-[var(--color-ink-2)]">{sub}</div> : null}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex overflow-hidden rounded-[9px] border border-[var(--color-axis)]">
      {options.map(([k, l]) => (
        <button
          key={k}
          onClick={() => onChange(k)}
          className={`px-2.5 py-1 text-[12px] font-semibold ${
            k === value ? "bg-[var(--color-surface-3)] text-[var(--color-ink)]" : "bg-[var(--color-surface-2)] text-[var(--color-muted)] hover:text-[var(--color-ink-2)]"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}
