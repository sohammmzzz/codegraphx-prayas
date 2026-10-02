"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Activity, BookOpen, BrainCircuit, Database, SlidersHorizontal, Sparkles } from "lucide-react";
import { API_BASE } from "@/lib/api";

const NAV = [
  { href: "/", label: "Control room", icon: Activity, sub: "Live digital twin" },
  { href: "/analysis", label: "Golden analysis", icon: Sparkles, sub: "Fingerprint & drivers" },
  { href: "/batches", label: "Batch records", icon: Database, sub: "Genealogy & IIoT" },
  { href: "/advisor", label: "Recipe advisor", icon: SlidersHorizontal, sub: "What-if & optimise" },
  { href: "/model", label: "Model & validation", icon: BrainCircuit, sub: "Accuracy & backtest" },
  { href: "/methodology", label: "Methodology", icon: BookOpen, sub: "How it works" },
];

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id="lg-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6d77a" />
          <stop offset="1" stopColor="#b98d1c" />
        </linearGradient>
      </defs>
      <path d="M16 2 L28 9 L28 23 L16 30 L4 23 L4 9 Z" fill="url(#lg-gold)" />
      <ellipse cx="16" cy="16" rx="7.5" ry="5" fill="#121826" />
      <line x1="10.5" y1="16" x2="21.5" y2="16" stroke="#d4a72c" strokeWidth="1.5" />
    </svg>
  );
}

export default function Sidebar() {
  const path = usePathname();
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const ping = () =>
      fetch(API_BASE + "/api/health")
        .then((r) => alive && setOk(r.ok))
        .catch(() => alive && setOk(false));
    ping();
    const id = setInterval(ping, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return (
    <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col border-r border-[var(--color-line)] bg-[#0c111d] px-3 py-4 md:flex">
      <div className="mb-6 flex items-center gap-2.5 px-2">
        <Logo />
        <div>
          <div className="text-[15px] font-bold leading-tight tracking-tight">Golden Batch</div>
          <div className="text-[11px] text-[var(--color-muted)]">PCM-500 · Line 2</div>
        </div>
      </div>
      <nav className="flex flex-col gap-1">
        {NAV.map((n) => {
          const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
          const Icon = n.icon;
          return (
            <Link
              key={n.href}
              href={n.href}
              className={`group flex items-center gap-3 rounded-lg px-2.5 py-2 transition ${
                active ? "bg-[var(--color-surface-2)] text-[var(--color-ink)]" : "text-[var(--color-ink-2)] hover:bg-[var(--color-surface)]"
              }`}
            >
              <Icon size={17} className={active ? "text-[var(--color-gold)]" : "text-[var(--color-muted)] group-hover:text-[var(--color-ink-2)]"} />
              <div className="leading-tight">
                <div className="text-[13px] font-semibold">{n.label}</div>
                <div className="text-[10.5px] text-[var(--color-muted)]">{n.sub}</div>
              </div>
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-2 px-2 text-[11px] text-[var(--color-muted)]">
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: ok === null ? "#7d879c" : ok ? "#0ca30c" : "#d03b3b" }}
          />
          {ok === null ? "Connecting to API…" : ok ? "API online" : "API offline"}
        </div>
        <div className="truncate" title={API_BASE}>
          {API_BASE.replace(/^https?:\/\//, "")}
        </div>
        <div>Paracetamol 500 mg · simulated plant</div>
      </div>
    </aside>
  );
}
