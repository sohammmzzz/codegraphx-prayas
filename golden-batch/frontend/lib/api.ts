"use client";

import { useEffect, useState } from "react";

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
export const WS_URL = API_BASE.replace(/^http/, "ws") + "/ws/live";

const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();

export async function getJSON<T>(path: string, useCache = true): Promise<T> {
  if (useCache && cache.has(path)) return cache.get(path) as T;
  if (useCache && inflight.has(path)) return inflight.get(path) as Promise<T>;
  const p = fetch(API_BASE + path)
    .then(async (r) => {
      if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${await r.text()}`);
      return r.json();
    })
    .then((d) => {
      if (useCache) cache.set(path, d);
      inflight.delete(path);
      return d;
    })
    .catch((e) => {
      inflight.delete(path);
      throw e;
    });
  if (useCache) inflight.set(path, p);
  return p as Promise<T>;
}

export async function postJSON<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(API_BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status} ${r.statusText} — ${await r.text()}`);
  return r.json();
}

/** Minimal data hook with a module-level cache (the analysis artefacts are static). */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(() => (path && cache.has(path) ? (cache.get(path) as T) : null));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    if (cache.has(path)) {
      setData(cache.get(path) as T);
      return;
    }
    setData(null);
    setError(null);
    getJSON<T>(path)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(String(e.message || e)));
    return () => {
      alive = false;
    };
  }, [path]);
  return { data, error, loading: !data && !error };
}
