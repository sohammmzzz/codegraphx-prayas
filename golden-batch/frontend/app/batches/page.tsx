"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Crown, Search, TriangleAlert } from "lucide-react";
import { useApi } from "@/lib/api";
import type { BatchRow, Meta } from "@/lib/types";
import { GOLD, fmt } from "@/lib/format";
import { ErrorBox, Loading, PageHeader, Seg } from "@/components/ui/Bits";

type SortKey = "date" | "gbi" | "dissolution" | "hardness" | "friability" | "content_uniformity" | "impurity_4ap" | "batch_yield" | "cycle_time";

export default function BatchesPage() {
  const { data, error } = useApi<{ total: number; rows: BatchRow[] }>("/api/batches?limit=5000");
  const { data: meta } = useApi<Meta>("/api/meta");
  const [filter, setFilter] = useState<"all" | "golden" | "released" | "rejected" | "events">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("date");
  const [desc, setDesc] = useState(true);
  const [page, setPage] = useState(0);
  const per = 40;

  const rows = useMemo(() => {
    let r = data?.rows ?? [];
    if (filter === "golden") r = r.filter((x) => x.golden);
    if (filter === "released") r = r.filter((x) => x.right_first_time);
    if (filter === "rejected") r = r.filter((x) => !x.right_first_time);
    if (filter === "events") r = r.filter((x) => x.events);
    if (q) r = r.filter((x) => x.batch_no.toLowerCase().includes(q.toLowerCase()) || String(x.campaign).toLowerCase().includes(q.toLowerCase()));
    const k = sort;
    r = [...r].sort((a, b) => {
      const va = a[k] as number | string;
      const vb = b[k] as number | string;
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return desc ? -c : c;
    });
    return r;
  }, [data, filter, q, sort, desc]);

  if (error) return <ErrorBox error={error} />;
  if (!data || !meta) return <Loading label="Loading batch records…" />;
  const cq = Object.fromEntries(meta.cqas.map((x) => [x.key, x]));
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const view = rows.slice(page * per, page * per + per);

  const H = ({ k, label, right = true }: { k: SortKey; label: string; right?: boolean }) => (
    <th
      className={`cursor-pointer select-none py-2 pr-3 font-medium ${right ? "text-right" : ""}`}
      onClick={() => {
        if (sort === k) setDesc(!desc);
        else {
          setSort(k);
          setDesc(true);
        }
      }}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sort === k ? desc ? <ArrowDown size={11} /> : <ArrowUp size={11} /> : null}
      </span>
    </th>
  );

  const cell = (r: BatchRow, key: string) => {
    const v = r[key] as number;
    const qa = cq[key];
    const oos = String(r.oos).split(",").includes(key);
    return (
      <td className={`tnum py-1.5 pr-3 text-right ${oos ? "font-bold text-[var(--color-critical)]" : ""}`}>{fmt(v, qa ? qa.decimals : 2)}</td>
    );
  };

  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader
        title="Batch records"
        sub="Every historical batch with its genealogy, as-executed parameters, IIoT trajectories, IPC and QC results. Out-of-spec values are red."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-2 top-2 text-[var(--color-muted)]" />
              <input
                className="input !pl-7"
                placeholder="Search batch / campaign"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            <Seg
              value={filter}
              onChange={(v) => {
                setFilter(v);
                setPage(0);
              }}
              options={[
                ["all", `All ${data.total}`],
                ["golden", "Golden"],
                ["released", "Released"],
                ["rejected", "Rejected"],
                ["events", "With deviations"],
              ]}
            />
          </div>
        }
      />
      <div className="card overflow-x-auto p-3">
        <table className="w-full min-w-[1100px] text-[12px]">
          <thead>
            <tr className="text-left text-[11px] text-[var(--color-muted)]">
              <th className="py-2 pr-3 font-medium">Batch</th>
              <H k="date" label="Date" right={false} />
              <th className="py-2 pr-3 font-medium">Campaign · MBR</th>
              <H k="gbi" label="GBI" right={false} />
              <th className="py-2 pr-3 font-medium">Status</th>
              <H k="dissolution" label="Diss. %" />
              <H k="hardness" label="Hard. kP" />
              <H k="friability" label="Friab. %" />
              <H k="content_uniformity" label="CU AV" />
              <H k="impurity_4ap" label="4-AP %" />
              <H k="batch_yield" label="Yield %" />
              <H k="cycle_time" label="Cycle h" />
            </tr>
          </thead>
          <tbody>
            {view.map((r) => (
              <tr key={r.batch_no} className="border-t border-[var(--color-line)] hover:bg-[var(--color-surface-2)]">
                <td className="py-1.5 pr-3">
                  <Link href={`/batches/${r.batch_no}`} className="tnum font-semibold hover:underline">
                    {r.batch_no}
                  </Link>
                  {r.golden ? <Crown size={12} className="ml-1 inline text-[var(--color-gold)]" /> : null}
                  {r.events ? (
                    <span title={String(r.events)}>
                      <TriangleAlert size={12} className="ml-1 inline text-[var(--color-warning)]" />
                    </span>
                  ) : null}
                </td>
                <td className="tnum py-1.5 pr-3 text-[var(--color-ink-2)]">{r.date}</td>
                <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">
                  {r.campaign} · {r.mbr_version}
                </td>
                <td className="py-1.5 pr-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-24 rounded bg-[var(--color-surface-3)]">
                      <div
                        className="h-2 rounded"
                        style={{ width: `${Math.max(2, r.gbi)}%`, background: r.golden ? GOLD : r.right_first_time ? "#3987e5" : "#d03b3b" }}
                      />
                    </div>
                    <span className="tnum w-9 font-semibold">{fmt(r.gbi, 1)}</span>
                  </div>
                </td>
                <td className="py-1.5 pr-3">
                  <span className={r.right_first_time ? "text-[var(--color-good)]" : "text-[var(--color-critical)]"}>
                    {r.right_first_time ? "✓ Released" : `✗ ${r.oos}`}
                  </span>
                </td>
                {cell(r, "dissolution")}
                {cell(r, "hardness")}
                {cell(r, "friability")}
                {cell(r, "content_uniformity")}
                {cell(r, "impurity_4ap")}
                <td className="tnum py-1.5 pr-3 text-right">{fmt(r.batch_yield, 1)}</td>
                <td className="tnum py-1.5 pr-3 text-right">{fmt(r.cycle_time, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex items-center justify-between text-[12px] text-[var(--color-muted)]">
          <span>
            {rows.length} batches · page {page + 1} / {pages}
          </span>
          <div className="flex gap-2">
            <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button className="btn" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
