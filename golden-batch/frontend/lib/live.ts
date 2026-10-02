"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api";
import type { Advice, LiveEvent, LiveState, Samples } from "./types";

export interface Toast {
  id: number;
  kind: "info" | "error";
  message: string;
}

export interface LiveStore {
  connected: boolean;
  state: LiveState | null;
  samples: Record<string, Samples>;
  advice: Advice | null;
  events: LiveEvent[];
  tick: { t: number; clock: string; lapse: number; optimizing: boolean } | null;
  version: number;
  toast: Toast | null;
}

type Msg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function mergeSamples(dst: Samples | undefined, src: Samples): Samples {
  if (!dst) {
    return {
      t: [...src.t],
      m: [...src.m],
      t2: [...src.t2],
      spe: [...src.spe],
      v: Object.fromEntries(Object.entries(src.v).map(([k, v]) => [k, [...v]])),
    };
  }
  const last = dst.t.length ? dst.t[dst.t.length - 1] : -Infinity;
  let i0 = 0;
  while (i0 < src.t.length && src.t[i0] <= last) i0++;
  if (i0 >= src.t.length) return dst;
  const before = dst.t.length;
  dst.t.push(...src.t.slice(i0));
  dst.m.push(...src.m.slice(i0));
  dst.t2.push(...src.t2.slice(i0));
  dst.spe.push(...src.spe.slice(i0));
  for (const [k, v] of Object.entries(src.v)) {
    if (!dst.v[k]) dst.v[k] = new Array(before).fill(null);
    dst.v[k].push(...v.slice(i0));
  }
  return dst;
}

const EMPTY: LiveStore = {
  connected: false,
  state: null,
  samples: {},
  advice: null,
  events: [],
  tick: null,
  version: 0,
  toast: null,
};

/** Connects to the backend's live control-room stream and keeps a merged view of it. */
export function useLive() {
  const store = useRef<LiveStore>({ ...EMPTY });
  const [, setVersion] = useState(0);
  const ws = useRef<WebSocket | null>(null);
  const raf = useRef<number | null>(null);
  const toastId = useRef(0);

  const bump = useCallback(() => {
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      store.current.version += 1;
      setVersion(store.current.version);
    });
  }, []);

  const handleOne = useCallback((m: Msg) => {
    const s = store.current;
    switch (m.type) {
      case "snapshot":
        s.state = m.state;
        s.samples = {};
        for (const [rid, smp] of Object.entries(m.samples as Record<string, Samples>)) {
          s.samples[rid] = mergeSamples(undefined, smp);
        }
        s.advice = m.advice;
        s.events = m.events || [];
        break;
      case "tick":
        if (s.state && m.batch_no !== s.state.batch.batch_no) {
          s.samples = {};
          s.advice = null;
        }
        for (const [rid, smp] of Object.entries(m.samples as Record<string, Samples>)) {
          s.samples[rid] = mergeSamples(s.samples[rid], smp);
        }
        s.tick = { t: m.t, clock: m.clock, lapse: m.lapse, optimizing: m.optimizing };
        if (s.state) {
          s.state.units = m.units;
          s.state.batch.t = m.t;
          s.state.batch.clock = m.clock;
          s.state.settings.optimizing = m.optimizing;
        }
        break;
      case "state":
        if (s.state && m.batch.batch_no !== s.state.batch.batch_no) {
          s.samples = {};
          s.advice = null;
        }
        s.state = m as LiveState;
        break;
      case "advice":
        s.advice = m.advice;
        break;
      case "event":
        // events can arrive both in a snapshot and in the next flush — keep each id once
        if (!s.events.some((e) => e.id === m.event.id)) s.events = [m.event, ...s.events].slice(0, 150);
        break;
      case "ack":
        if (m.message) s.toast = { id: ++toastId.current, kind: "info", message: m.message };
        break;
      case "error":
        s.toast = { id: ++toastId.current, kind: "error", message: m.message };
        break;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const sock = new WebSocket(WS_URL);
      ws.current = sock;
      sock.onopen = () => {
        retry = 0;
        store.current.connected = true;
        bump();
      };
      sock.onclose = () => {
        store.current.connected = false;
        bump();
        if (alive) timer = setTimeout(connect, Math.min(5000, 400 * 2 ** retry++));
      };
      sock.onerror = () => sock.close();
      sock.onmessage = (ev) => {
        const msg = JSON.parse(ev.data) as Msg;
        if (msg.type === "batch") (msg.messages as Msg[]).forEach(handleOne);
        else handleOne(msg);
        bump();
      };
    };
    connect();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      ws.current?.close();
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [bump, handleOne]);

  const send = useCallback((msg: Record<string, unknown>) => {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  return { ...store.current, send };
}
