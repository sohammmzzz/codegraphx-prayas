"use client";

import type { LiveState, Num, UnitState } from "@/lib/types";
import { fmt } from "@/lib/format";

const GOLD = "#d4a72c";
const INK = "#f3f5f9";
const INK2 = "#b7bfd0";
const MUTED = "#7d879c";
const STEEL = "#3a4560";
const STEEL_L = "#56637f";
const CRIT = "#d03b3b";
const GOOD = "#0ca30c";
const WARN = "#fab219";
const LOT_COLORS: Record<string, string> = { A: "#3987e5", B: "#d95926", C: "#199e70" };

export type UnitId = "RM" | "GRAN" | "FBD" | "MILL" | "BLEND" | "PRESS" | "QC";

interface Props {
  state: LiveState;
  selected: string;
  onSelect: (unit: UnitId) => void;
}

function v(values: Record<string, Num> | undefined, k: string): number | null {
  const x = values?.[k];
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function tempColor(t: number | null) {
  if (t === null) return "#5b6b8c";
  const a = Math.max(0, Math.min(1, (t - 25) / 55));
  const c0 = [91, 143, 229];
  const c1 = [236, 131, 90];
  const c = c0.map((x, i) => Math.round(x + (c1[i] - x) * a));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Centered info block under a unit: name, status + progress, live values. */
function Info({
  x,
  y,
  title,
  status,
  values,
  u,
  selected,
  w = 150,
}: {
  x: number;
  y: number;
  title: string;
  status: string;
  values?: string;
  u?: UnitState;
  selected?: boolean;
  w?: number;
}) {
  const running = u?.status === "running";
  const tone = u?.alarm ? WARN : running ? GOOD : MUTED;
  return (
    <g transform={`translate(${x},${y})`}>
      {selected ? <rect x={-w / 2} y={-13} width={w} height={values ? 58 : 44} rx={8} fill="#1a2236" stroke={GOLD} strokeOpacity={0.5} /> : null}
      <text y={0} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={MUTED} letterSpacing="0.08em">
        {title.toUpperCase()}
      </text>
      <text y={15} textAnchor="middle" fontSize={11} fontWeight={600} fill={running ? INK : INK2}>
        <tspan fill={tone} className={u?.alarm ? "blink" : undefined}>
          ●{" "}
        </tspan>
        {status}
      </text>
      {running ? (
        <g transform={`translate(${-55},21)`}>
          <rect width={110} height={3} rx={1.5} fill="#1f2940" />
          <rect width={110 * Math.max(0, Math.min(1, u?.progress ?? 0))} height={3} rx={1.5} fill={tone} />
        </g>
      ) : null}
      {values ? (
        <text y={38} textAnchor="middle" fontSize={11} fill={INK2} className="tnum">
          {values}
        </text>
      ) : null}
    </g>
  );
}

function Pipe({ d, active, color = STEEL_L }: { d: string; active: boolean; color?: string }) {
  return (
    <g>
      <path d={d} fill="none" stroke="#1c2436" strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
      <path
        d={d}
        fill="none"
        stroke={active ? color : "#2a3348"}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={active ? "flow" : undefined}
      />
    </g>
  );
}

function LotTag({ x, y, lot }: { x: number; y: number; lot: string }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <rect width={22} height={15} rx={4} fill={LOT_COLORS[lot]} />
      <text x={11} y={11} fontSize={10} fontWeight={800} textAnchor="middle" fill="#0d1220">
        {lot}
      </text>
    </g>
  );
}

export default function PlantDiagram({ state, selected, onSelect }: Props) {
  const u = state.units;
  const runs = Object.fromEntries(state.runs.map((r) => [r.id, r]));
  const { GRAN: gran, FBD: fbd, MILL: mill, BLEND: blend, PRESS: press, QC: qc, RM: rm } = u;
  const running = (x: UnitState | undefined) => x?.status === "running";

  const impRpm = v(gran?.values, "impeller_speed") ?? 0;
  const spraying = (v(gran?.values, "spray_rate") ?? 0) > 0.2;
  const granFill = running(gran) ? 0.3 + 0.4 * (gran?.progress ?? 0) : 0;
  const inlet = v(fbd?.values, "inlet_air_temp");
  const turret = v(press?.values, "turret_speed") ?? 0;
  const blendDone = runs["S2:blending"]?.status === "done";
  const blendStarted = running(blend) || blendDone;

  const lotBinFill = (lot: string) => {
    if (blendStarted) return running(blend) ? Math.max(0, 1 - (blend?.progress ?? 0) * 5) : 0;
    const mr = runs[`${lot}:milling`];
    if (!mr) return 0;
    if (mr.status === "done") return 1;
    if (mr.status === "running") return mill?.progress ?? 0;
    return 0;
  };
  const qcRevealed = state.qc?.revealed.length ?? 0;
  const verdict = state.qc?.complete ? (state.qc.rft ? "RELEASED" : "REJECTED") : null;
  const sel = (id: UnitId) => ({ onClick: () => onSelect(id), style: { cursor: "pointer" } });
  const status = (x: UnitState | undefined, idle = "Idle") =>
    running(x) ? `${x?.lot ? `Sub-lot ${x.lot} · ` : ""}${Math.round((x?.progress ?? 0) * 100)}%` : idle;

  return (
    <svg viewBox="0 0 1200 560" className="h-auto w-full select-none" role="img" aria-label="Process flow diagram of the tablet line">
      <defs>
        <linearGradient id="steel" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2b3550" />
          <stop offset="0.5" stopColor="#4a5778" />
          <stop offset="1" stopColor="#2b3550" />
        </linearGradient>
        <linearGradient id="granule" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ebe6d6" />
          <stop offset="1" stopColor="#b8b19c" />
        </linearGradient>
        <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor={GOLD} stopOpacity="0.32" />
          <stop offset="1" stopColor={GOLD} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* stage bands */}
      <rect x={6} y={6} width={1188} height={282} rx={14} fill="#0d1220" stroke="#1b2338" />
      <text x={22} y={27} fontSize={10.5} fontWeight={700} fill={MUTED} letterSpacing="0.12em">
        STAGE 1 · GRANULATION TRAIN — THREE SUB-LOTS (A · B · C)
      </text>
      <rect x={6} y={298} width={1188} height={256} rx={14} fill="#0d1220" stroke="#1b2338" />
      <text x={22} y={319} fontSize={10.5} fontWeight={700} fill={MUTED} letterSpacing="0.12em">
        STAGE 2 · ONE BATCH NUMBER — {state.batch.batch_no}
      </text>

      {/* pipes */}
      <Pipe d="M152,150 L200,150" active={running(gran) || running(rm)} />
      <Pipe d="M338,182 L380,182 L380,196 L428,196" active={running(fbd)} />
      <Pipe d="M532,96 L592,96 L592,150 L628,150" active={running(mill)} />
      <Pipe d="M722,170 L786,170" active={running(mill)} color={mill?.lot ? LOT_COLORS[mill.lot] : STEEL_L} />
      <Pipe d="M1110,196 L1168,196 L1168,404 L1092,404" active={running(blend)} color={GOLD} />
      <Pipe d="M990,408 L912,408" active={running(press)} />
      <Pipe d="M672,420 L588,420" active={running(qc) || !!state.qc} />
      <Pipe d="M418,420 L356,420" active={!!verdict} color={verdict === "REJECTED" ? CRIT : GOLD} />

      {/* ---------------- raw materials */}
      <g {...sel("RM")}>
        {selected === "RM" ? <ellipse cx={86} cy={118} rx={80} ry={74} fill="url(#glow)" /> : null}
        {(
          [
            ["API", 30, 62, "#c9d4ea"],
            ["MCC", 88, 62, "#e3dcc6"],
            ["PVP", 30, 124, "#d9c7e8"],
            ["MgSt", 88, 124, "#cfe3d9"],
          ] as [string, number, number, string][]
        ).map(([lbl, x, y, c]) => (
          <g key={lbl} transform={`translate(${x},${y})`}>
            <ellipse cx={22} cy={4} rx={20} ry={5} fill={c} opacity={0.85} />
            <rect x={2} y={4} width={40} height={40} fill={c} opacity={0.55} />
            <ellipse cx={22} cy={44} rx={20} ry={5} fill={c} opacity={0.7} />
            <line x1={2} y1={18} x2={42} y2={18} stroke="#0d1220" strokeOpacity={0.35} />
            <text x={22} y={33} fontSize={9.5} textAnchor="middle" fontWeight={700} fill="#0d1220">
              {lbl}
            </text>
          </g>
        ))}
      </g>
      <Info
        x={86}
        y={214}
        title="Raw materials"
        status={running(rm) ? `Dispensing ${Math.round((rm?.progress ?? 0) * 100)}%` : "4 materials · CoA ✓"}
        values={running(rm) ? `${fmt(v(rm?.values, "weighed_kg"), 0)} kg weighed` : `API lot ${state.lots[0]?.ids.api_lot ?? ""}`}
        u={rm}
        selected={selected === "RM"}
        w={160}
      />

      {/* ---------------- high-shear granulator */}
      <g {...sel("GRAN")}>
        {selected === "GRAN" ? <ellipse cx={270} cy={140} rx={90} ry={78} fill="url(#glow)" /> : null}
        <line x1={270} y1={44} x2={270} y2={88} stroke={STEEL_L} strokeWidth={3} />
        <path d="M262,88 L278,88 L274,96 L266,96 Z" fill={STEEL_L} />
        {spraying
          ? [0, 1, 2, 3, 4].map((i) => (
              <circle key={i} cx={258 + i * 6} cy={102} r={1.8} fill="#7fb3ff" className="drip" style={{ animationDelay: `${i * 0.13}s` }} />
            ))
          : null}
        <path d="M202,96 L338,96 L327,198 Q270,216 213,198 Z" fill="url(#steel)" stroke="#5c6a8c" strokeWidth={1.2} />
        <path d="M209,106 L331,106" stroke="#0d1220" strokeOpacity={0.4} />
        {granFill > 0 ? (
          <path
            d={`M${214},${198 - granFill * 78} L${326},${198 - granFill * 78} L327,198 Q270,216 213,198 Z`}
            fill="url(#granule)"
            opacity={0.9}
          />
        ) : null}
        <g transform="translate(270,190)">
          <g className={running(gran) ? "spin" : undefined} style={{ animationDuration: `${Math.max(0.25, 120 / Math.max(impRpm, 1))}s` }}>
            {[0, 120, 240].map((a) => (
              <rect key={a} x={-2.5} y={-36} width={5} height={36} rx={2} fill="#9aa8c7" transform={`rotate(${a})`} />
            ))}
            <circle r={6} fill="#c7d0e4" />
          </g>
        </g>
        <g transform="translate(320,152)">
          <g className={running(gran) ? "spin" : undefined} style={{ animationDuration: "0.25s" }}>
            <rect x={-9} y={-1.5} width={18} height={3} fill="#c7d0e4" />
            <rect x={-1.5} y={-9} width={3} height={18} fill="#c7d0e4" />
          </g>
        </g>
        {gran?.lot && running(gran) ? <LotTag x={208} y={100} lot={gran.lot} /> : null}
      </g>
      <Info
        x={270}
        y={234}
        title="High-shear granulator"
        status={status(gran)}
        values={running(gran) ? `${fmt(impRpm, 0)} rpm · ${fmt(v(gran?.values, "impeller_power"), 1)} kW · ${fmt(v(gran?.values, "spray_rate"), 2)} kg/min` : undefined}
        u={gran}
        selected={selected === "GRAN"}
        w={190}
      />

      {/* ---------------- fluid-bed dryer */}
      <g {...sel("FBD")}>
        {selected === "FBD" ? <ellipse cx={480} cy={130} rx={86} ry={92} fill="url(#glow)" /> : null}
        <rect x={445} y={40} width={70} height={34} rx={6} fill="#2b3550" stroke="#5c6a8c" />
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={452 + i * 15} y={44} width={10} height={26} rx={3} fill="#3c4766" />
        ))}
        <path d="M430,74 L530,74 L530,166 L505,204 L455,204 L430,166 Z" fill="url(#steel)" stroke="#5c6a8c" strokeWidth={1.2} />
        <rect x={438} y={82} width={84} height={80} rx={4} fill="#0b1120" opacity={0.75} />
        {running(fbd)
          ? Array.from({ length: 14 }).map((_, i) => (
              <circle
                key={i}
                cx={446 + ((i * 37) % 70)}
                cy={134 + ((i * 13) % 22)}
                r={2.6}
                fill="url(#granule)"
                className="bounce"
                style={{ animationDelay: `${(i % 5) * 0.17}s`, animationDuration: `${0.6 + (i % 3) * 0.2}s` }}
              />
            ))
          : null}
        {running(fbd)
          ? [0, 1, 2].map((i) => (
              <path
                key={i}
                d={`M${462 + i * 18},200 l0,-14 m-4,4 l4,-4 l4,4`}
                stroke={tempColor(inlet)}
                strokeWidth={2}
                fill="none"
                className="rise"
                style={{ animationDelay: `${i * 0.35}s` }}
              />
            ))
          : null}
        {fbd?.lot && running(fbd) ? <LotTag x={436} y={86} lot={fbd.lot} /> : null}
      </g>
      <Info
        x={480}
        y={234}
        title="Fluid-bed dryer"
        status={status(fbd)}
        values={
          running(fbd)
            ? `in ${fmt(inlet, 0)}°C · bed ${fmt(v(fbd?.values, "bed_temp"), 1)}°C · NIR ${fmt(v(fbd?.values, "nir_moisture"), 1)}%`
            : undefined
        }
        u={fbd}
        selected={selected === "FBD"}
        w={196}
      />

      {/* ---------------- cone mill */}
      <g {...sel("MILL")}>
        {selected === "MILL" ? <ellipse cx={675} cy={150} rx={66} ry={62} fill="url(#glow)" /> : null}
        <path d="M630,112 L720,112 L690,190 L660,190 Z" fill="url(#steel)" stroke="#5c6a8c" strokeWidth={1.2} />
        <g transform="translate(675,150)">
          <g className={running(mill) ? "spin" : undefined} style={{ animationDuration: "0.35s" }}>
            <rect x={-18} y={-2} width={36} height={4} fill="#9aa8c7" />
            <rect x={-2} y={-14} width={4} height={28} fill="#9aa8c7" />
          </g>
        </g>
        <rect x={662} y={190} width={26} height={10} fill={STEEL} />
        {mill?.lot && running(mill) ? <LotTag x={634} y={92} lot={mill.lot} /> : null}
      </g>
      <Info
        x={675}
        y={234}
        title="Cone mill"
        status={status(mill)}
        values={running(mill) ? `load ${fmt(v(mill?.values, "mill_load"), 0)}%` : undefined}
        u={mill}
        selected={selected === "MILL"}
        w={130}
      />

      {/* ---------------- sub-lot bins */}
      <text x={948} y={52} fontSize={10} textAnchor="middle" fill={MUTED}>
        Dried, milled sub-lots awaiting the final blend
      </text>
      {state.lots.map((lot, i) => {
        const x = 790 + i * 110;
        const fill = lotBinFill(lot.lot);
        const ipc = lot.ipc_lab || lot.ipc_vm;
        const col = LOT_COLORS[lot.lot];
        const shape = `M${x},86 L${x + 84},86 L${x + 84},170 L${x + 58},200 L${x + 26},200 L${x},170 Z`;
        return (
          <g key={lot.lot}>
            <clipPath id={`bin${lot.lot}`}>
              <path d={shape} />
            </clipPath>
            <path d={shape} fill="#141b2c" />
            <rect
              x={x}
              y={200 - 114 * fill}
              width={84}
              height={114 * fill}
              fill="url(#granule)"
              opacity={0.85}
              clipPath={`url(#bin${lot.lot})`}
              style={{ transition: "y 0.4s, height 0.4s" }}
            />
            <path d={shape} fill="none" stroke={col} strokeWidth={1.5} />
            <rect x={x + 28} y={64} width={28} height={17} rx={4} fill={col} />
            <text x={x + 42} y={76.5} fontSize={11} fontWeight={800} textAnchor="middle" fill="#0d1220">
              {lot.lot}
            </text>
            <text x={x + 42} y={222} fontSize={10.5} textAnchor="middle" fontWeight={600} fill={lot.ipc_lab ? INK : lot.ipc_vm ? "#9085e9" : MUTED}>
              {lot.ipc_lab ? "Lab IPC ✓" : lot.ipc_vm ? "Soft-sensor IPC" : lot.status === "pending" ? "Pending" : "In process"}
            </text>
            {ipc ? (
              <>
                <text x={x + 42} y={238} fontSize={10.5} textAnchor="middle" fill={INK2} className="tnum">
                  LOD {fmt(ipc.granule_lod, 2)}%
                </text>
                <text x={x + 42} y={253} fontSize={10.5} textAnchor="middle" fill={INK2} className="tnum">
                  D50 {fmt(ipc.granule_d50, 0)} µm
                </text>
              </>
            ) : null}
          </g>
        );
      })}

      {/* ---------------- bin blender */}
      <g {...sel("BLEND")}>
        {selected === "BLEND" ? <ellipse cx={1040} cy={408} rx={82} ry={80} fill="url(#glow)" /> : null}
        <line x1={985} y1={470} x2={1095} y2={470} stroke={STEEL} strokeWidth={4} />
        <line x1={995} y1={470} x2={1012} y2={404} stroke={STEEL} strokeWidth={4} />
        <line x1={1085} y1={470} x2={1068} y2={404} stroke={STEEL} strokeWidth={4} />
        <g transform="translate(1040,400)">
          <g className={running(blend) ? "rock" : undefined}>
            <path
              d="M-38,-46 L38,-46 L38,22 L14,46 L-14,46 L-38,22 Z"
              fill="url(#steel)"
              stroke={GOLD}
              strokeOpacity={running(blend) ? 0.8 : 0.25}
              strokeWidth={1.4}
            />
            {blendStarted ? <path d="M-34,-4 L34,-4 L34,20 L12,42 L-12,42 L-34,20 Z" fill="url(#granule)" opacity={0.85} /> : null}
          </g>
          <circle r={5} fill="#c7d0e4" />
        </g>
      </g>
      <Info
        x={1040}
        y={498}
        title="Bin blender"
        status={running(blend) ? `Lubrication · ${Math.round((blend?.progress ?? 0) * 100)}%` : blendDone ? "Blend complete" : "Waiting for A · B · C"}
        values={
          running(blend)
            ? `${fmt(v(blend?.values, "revolutions"), 0)} rev · NIR RSD ${fmt(v(blend?.values, "nir_blend_rsd"), 2)}%`
            : undefined
        }
        u={blend}
        selected={selected === "BLEND"}
        w={180}
      />

      {/* ---------------- rotary tablet press */}
      <g {...sel("PRESS")}>
        {selected === "PRESS" ? <ellipse cx={795} cy={410} rx={112} ry={78} fill="url(#glow)" /> : null}
        <rect x={700} y={346} width={190} height={18} rx={4} fill="#2b3550" />
        <rect x={712} y={458} width={166} height={18} rx={4} fill="#2b3550" />
        <rect x={706} y={364} width={10} height={94} fill={STEEL} />
        <rect x={874} y={364} width={10} height={94} fill={STEEL} />
        <g transform="translate(795,410)">
          <ellipse rx={70} ry={22} fill="#1d2539" stroke="#5c6a8c" />
          <g className={running(press) ? "spin" : undefined} style={{ animationDuration: `${Math.max(0.6, 90 / Math.max(turret, 1))}s` }}>
            {Array.from({ length: 12 }).map((_, i) => (
              <rect key={i} x={-3} y={-58} width={6} height={16} rx={2} fill="#9aa8c7" transform={`rotate(${i * 30})`} />
            ))}
            <circle r={36} fill="none" stroke="#56637f" strokeDasharray="4 6" />
          </g>
          <circle r={9} fill="#c7d0e4" />
        </g>
        <path d="M860,432 L905,448" stroke={STEEL_L} strokeWidth={4} />
        {running(press)
          ? [0, 1, 2, 3].map((i) => (
              <ellipse key={i} cx={866} cy={432} rx={4.5} ry={2.6} fill="#f2efe6" className="fall" style={{ animationDelay: `${i * 0.27}s` }} />
            ))
          : null}
      </g>
      <Info
        x={795}
        y={498}
        title="Rotary tablet press"
        status={
          running(press)
            ? `${Math.round((press?.progress ?? 0) * 100)}% · ${fmt(v(press?.values, "tablets_produced"), 0)}k tablets`
            : runs["S2:compression"]?.status === "done"
              ? "Compression complete"
              : "Idle"
        }
        values={
          running(press)
            ? `${fmt(v(press?.values, "main_force"), 1)} kN · ${fmt(turret, 0)} rpm · eject ${fmt(v(press?.values, "ejection_force"), 0)} N`
            : undefined
        }
        u={press}
        selected={selected === "PRESS"}
        w={210}
      />

      {/* ---------------- QC laboratory */}
      <g {...sel("QC")}>
        {selected === "QC" ? <ellipse cx={503} cy={414} rx={92} ry={70} fill="url(#glow)" /> : null}
        <rect x={430} y={356} width={146} height={112} rx={10} fill="#141b2c" stroke="#2b3550" />
        <path
          d="M455,376 L455,398 L440,428 Q438,436 446,436 L478,436 Q486,436 484,428 L469,398 L469,376 Z"
          fill="#1d2539"
          stroke="#7fb3ff"
          strokeOpacity={0.6}
        />
        <path d="M444,424 L480,424 L484,428 Q486,436 478,436 L446,436 Q438,436 440,428 Z" fill="#3987e5" opacity={0.55} />
        {running(qc)
          ? [0, 1, 2].map((i) => (
              <circle key={i} cx={455 + i * 6} cy={424} r={2} fill="#bcd6ff" className="rise" style={{ animationDelay: `${i * 0.4}s` }} />
            ))
          : null}
        {Array.from({ length: 8 }).map((_, i) => {
          const done = i < qcRevealed;
          return (
            <g key={i} transform={`translate(${500 + (i % 2) * 34},${376 + Math.floor(i / 2) * 20})`}>
              <rect width={28} height={15} rx={3} fill={done ? "#183224" : "#1f2940"} />
              <text x={14} y={11} fontSize={9.5} textAnchor="middle" fill={done ? GOOD : MUTED}>
                {done ? "✓" : "…"}
              </text>
            </g>
          );
        })}
      </g>
      <Info
        x={503}
        y={498}
        title="QC laboratory"
        status={running(qc) ? `Testing · ${qcRevealed}/8 results` : state.qc?.complete ? "All 8 tests complete" : "Awaiting samples"}
        u={qc}
        selected={selected === "QC"}
        w={170}
      />

      {/* ---------------- release */}
      <g>
        <rect
          x={150}
          y={356}
          width={206}
          height={112}
          rx={12}
          fill="#141b2c"
          stroke={verdict ? (verdict === "RELEASED" ? (state.qc?.golden ? GOLD : GOOD) : CRIT) : "#2b3550"}
          strokeWidth={verdict ? 2 : 1}
        />
        {verdict ? (
          <>
            {state.qc?.golden ? <circle cx={253} cy={404} r={48} fill="url(#glow)" /> : null}
            <text
              x={253}
              y={382}
              fontSize={11}
              textAnchor="middle"
              fontWeight={800}
              fill={verdict === "RELEASED" ? (state.qc?.golden ? GOLD : GOOD) : CRIT}
              letterSpacing="0.1em"
            >
              {state.qc?.golden ? "★ GOLDEN BATCH" : verdict}
            </text>
            <text x={253} y={418} fontSize={28} textAnchor="middle" fontWeight={800} fill={INK} className="tnum">
              {fmt(state.qc?.gbi ?? null, 1)}
            </text>
            <text x={253} y={438} fontSize={10} textAnchor="middle" fill={MUTED}>
              Golden Batch Index
            </text>
            <text x={253} y={455} fontSize={10} textAnchor="middle" fill={MUTED}>
              {state.qc?.golden ? "released · golden class" : verdict === "RELEASED" ? "released · right first time" : "out of specification"}
            </text>
          </>
        ) : (
          <>
            <text x={253} y={406} fontSize={12} textAnchor="middle" fill={INK2} fontWeight={600}>
              Batch release
            </text>
            <text x={253} y={424} fontSize={10} textAnchor="middle" fill={MUTED}>
              awaiting QC results
            </text>
          </>
        )}
      </g>
      <text x={253} y={498} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={MUTED} letterSpacing="0.08em">
        RELEASE
      </text>
    </svg>
  );
}
