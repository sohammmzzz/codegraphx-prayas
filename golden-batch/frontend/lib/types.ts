// ---------------------------------------------------------------------------------------
// Types mirroring the FastAPI backend responses
// ---------------------------------------------------------------------------------------

export type Num = number | null;

export interface Parameter {
  key: string;
  label: string;
  unit: string;
  stage: "S1" | "S2";
  unit_op: string;
  min: number;
  max: number;
  nominal: number;
  step: number;
  decimals: number;
  description: string;
  span: number;
}

export interface Material {
  key: string;
  label: string;
  unit: string;
  material: string;
  stage: "S1" | "S2";
  spec_min: number;
  spec_max: number;
  decimals: number;
  description: string;
}

export interface QualityAttr {
  key: string;
  label: string;
  unit: string;
  kind: "target" | "max" | "min";
  target: number;
  lsl: Num;
  usl: Num;
  d_low: Num;
  d_high: Num;
  weight: number;
  decimals: number;
  method: string;
  description: string;
}

export interface SignalDef {
  key: string;
  label: string;
  unit: string;
  lo: number;
  hi: number;
  decimals: number;
}

export interface PhaseDef {
  key: string;
  label: string;
  unit: string;
  stage: "S1" | "S2";
  dt_min: number;
  signals: SignalDef[];
}

export interface Meta {
  product: {
    name: string;
    code: string;
    dosage_form: string;
    tablet_weight_mg: number;
    api_per_tablet_mg: number;
    line: string;
    site: string;
    sublot_dry_mass_kg: number;
    sublots_per_batch: number;
    press_stations: number;
  };
  sublots: string[];
  parameters: Parameter[];
  materials: Material[];
  environment: Material[];
  sublot_ipc: QualityAttr[];
  cqas: QualityAttr[];
  kpis: QualityAttr[];
  batch_ipc: SignalDef[];
  phases: PhaseDef[];
  units: Record<string, string>;
  quality_weight: number;
  golden: {
    threshold: number;
    count: number;
    quantile: number;
    reference: { batch_no: string; gbi: number; date: string };
    recipe: Record<string, number>;
  };
  monitoring: { signals: Record<string, string[]>; canonical: Record<string, number[]>; grid: number };
  phase_durations: Record<string, { median: number; p05: number; p95: number }>;
}

export interface Band {
  p05: Num[];
  p25: Num[];
  p50: Num[];
  p75: Num[];
  p95: Num[];
  mean: Num[];
  sd: Num[];
}
export type Envelopes = Record<string, Record<string, Band>>;

export interface Quantiles {
  p05: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface VarWindow {
  key: string;
  label: string;
  unit: string;
  golden: Quantiles;
  all: Quantiles;
  min: number;
  max: number;
  ks: number;
  effect: number;
  nominal?: number;
  range?: [number, number];
  spec?: [Num, Num];
  target?: number;
  stage?: string;
  material?: string;
  level?: string;
  kind?: string;
  unit_op?: string;
}

export interface CqaStat {
  key: string;
  label: string;
  unit: string;
  lsl: Num;
  usl: Num;
  target: number;
  kind: string;
  mean: number;
  sd: number;
  golden_mean: number;
  golden_sd: number;
  cpk: Num;
  golden_cpk: Num;
  oos: number;
  hist: { edges: number[]; all: number[]; golden: number[]; rejected: number[] };
}

export interface Driver {
  key: string;
  label: string;
  group: "material" | "environment" | "parameter";
  stage: string;
  importance: number;
  per_cqa: Record<string, number>;
}

export interface ResponseCurve {
  key: string;
  label: string;
  unit: string;
  stage: string;
  x: number[];
  gbi: number[];
  p_in_spec: number[];
  cqa: Record<string, number[]>;
  golden_value: number;
  nominal: number;
}

export interface BacktestRow {
  batch_no: string;
  date: string;
  actual_gbi: number;
  actual_rft: boolean;
  ai_gbi: number;
  ai_rft: boolean;
  golden_gbi: number;
  golden_rft: boolean;
  predicted_gain: number;
  n_tweaks: number;
}

export interface BacktestAgg {
  mean_gbi: number;
  median_gbi: number;
  rft_rate: number;
  golden_rate: number;
}

export interface Analysis {
  generated_at: string;
  summary: {
    period: [string, string];
    n_batches: number;
    n_sublots: number;
    n_lots: number;
    lots_by_material: Record<string, number>;
    rft_rate: number;
    n_rejected: number;
    golden_count: number;
    golden_threshold: number;
    reference: { batch_no: string; gbi: number; date: string };
    median_gbi_all: number;
    median_gbi_released: number;
    median_gbi_golden: number;
    oos_by_cqa: Record<string, number>;
    monthly: { month: string; batches: number; median_gbi: number; rft_rate: number; golden: number }[];
    by_mbr: { mbr_version: string; batches: number; median_gbi: number; rft_rate: number }[];
    by_campaign: { campaign: string; batches: number; median_gbi: number; rft_rate: number }[];
    by_supplier: { suppliers: string; batches: number; median_gbi: number; golden_rate: number }[];
    events: number;
  };
  golden: Meta["golden"] & { ids: string[] };
  fingerprint: {
    materials: VarWindow[];
    environment: VarWindow[];
    parameters: VarWindow[];
    ipc: VarWindow[];
    batch_ipc: VarWindow[];
    quality: VarWindow[];
    kpis: VarWindow[];
  };
  cqa_stats: CqaStat[];
  phase_durations: Meta["phase_durations"];
  monitors: Record<
    string,
    {
      phase: string;
      signals: string[];
      inputs: string[];
      components: number;
      t2_limit: number;
      spe_limit: number;
      n_batches: number;
      expected_r2: Record<string, number>;
    }
  >;
  drivers: Driver[];
  response_curves: ResponseCurve[];
  correlations: { rows: string[]; cols: string[]; values: number[][] };
  backtest: {
    n: number;
    golden_threshold: number;
    as_run: BacktestAgg;
    advisor: BacktestAgg;
    static_golden: BacktestAgg;
    improved_rate: number;
    advisor_beats_static: number;
    rows: BacktestRow[];
  };
  cqa_keys: string[];
}

export interface Metrics {
  r2: number;
  rmse: number;
  mae: number;
}

export interface StageCard {
  algorithm: string;
  cv_rmse: Record<string, number>;
  test: Metrics;
  baseline_rmse: number;
  sigma: number;
}

export interface ModelCard {
  split: {
    train_batches: number;
    test_batches: number;
    train_period: [string, string];
    test_period: [string, string];
    train_sublots: number;
    test_sublots: number;
  };
  features: { stage1: string[]; stage2: string[]; vm: string[] };
  stage1: Record<string, StageCard>;
  stage2: Record<string, StageCard>;
  vm: Record<string, StageCard>;
  chain: Record<string, Metrics & { sigma: number }>;
  gbi: { r2_released: number; spearman: number; mae_released: number };
  rft: {
    n_rejected: number;
    n_test: number;
    accuracy: number;
    recall_rejected: Num;
    precision_rejected: Num;
    auc: Num;
  };
  scatter: {
    stage2: Record<string, { actual: number[]; pred: number[] }>;
    chain: Record<string, { actual: number[]; pred: number[] }>;
    stage1: Record<string, { actual: number[]; pred: number[] }>;
    vm: Record<string, { actual: number[]; pred: number[] }>;
    gbi: { actual: number[]; pred: number[]; batch_no: string[] };
  };
}

export interface BatchRow {
  batch_no: string;
  date: string;
  start: string;
  campaign: string;
  mbr_version: string;
  status: "Released" | "Rejected";
  golden: boolean;
  gbi: number;
  D_quality: number;
  right_first_time: boolean;
  oos: string;
  events: string;
  batch_yield: number;
  cycle_time: number;
  ambient_rh: number;
  mgst_ssa: number;
  api_d50_mean: number;
  [cqa: string]: string | number | boolean;
}

export interface BatchDetail {
  batch: Record<string, string | number | boolean | null>;
  sublots: Record<string, string | number | null>[];
  lots: Record<string, string | number | null>[];
  desirability: Record<string, number>;
  rank: number;
  of: number;
  golden_threshold: number;
}

export interface PhaseTrajectory {
  duration: number;
  landmarks: number[];
  aligned: Record<string, Num[]>;
}

export interface BatchTrajectories {
  grid: number[];
  sublots: Record<string, Record<string, PhaseTrajectory>>;
  batch: Record<string, PhaseTrajectory>;
}

// ---- predictions / advisor ------------------------------------------------------------
export interface CqaPrediction {
  value: number;
  sigma: number;
  lo: number;
  hi: number;
  p_in_spec?: number;
  d?: number;
}

export interface Prediction {
  cqa: Record<string, CqaPrediction>;
  gbi: number;
  gbi_soft: number;
  p_in_spec: number;
  lots: Record<string, number>[];
  support: number;
  t?: number;
}

export interface TweakEffect {
  cqa: string;
  label: string;
  unit: string;
  from: number;
  to: number;
  delta_d: number;
  weighted: number;
}

export interface Tweak {
  key: string;
  label: string;
  unit: string;
  stage: "S1" | "S2";
  unit_op: string;
  scope: string;
  current: number;
  recommended: number;
  delta: number;
  delta_pct_span: number;
  impact_gbi: number;
  effects: TweakEffect[];
  rationale: string;
}

export interface Advice {
  keys: string[];
  current: Prediction;
  recommended: Prediction;
  tweaks: Tweak[];
  gain: number;
  recipe: { lots: Record<string, number>[]; stage2: Record<string, number> };
  status: string;
  version?: number;
  batch_no?: string;
  t?: number;
  lot_status?: string[];
  s2_status?: string;
}

export interface BatchAdvice extends Advice {
  simulated: {
    actual: { gbi: number; rft: boolean; cqa: Record<string, number>; kpi: Record<string, number> };
    advisor: { gbi: number; rft: boolean; cqa: Record<string, number>; kpi: Record<string, number> };
  };
}

// ---- live ----------------------------------------------------------------------------
export interface Samples {
  t: number[];
  m: number[];
  v: Record<string, Num[]>;
  t2: Num[];
  spe: Num[];
}

export interface RunMeta {
  id: string;
  phase: string;
  unit: string;
  lot: string | null;
  status: "pending" | "running" | "done";
  start: Num;
  end: Num;
  sp: Record<string, number>;
  actual: Record<string, number>;
  landmarks: Num[] | null;
  disturbances: string[];
  expected: Record<string, Num[]> | null;
}

export interface UnitState {
  status: "running" | "idle";
  run?: string;
  lot?: string | null;
  phase?: string;
  progress?: number;
  values?: Record<string, Num>;
  remaining?: number;
  alarm?: boolean;
}

export interface LotState {
  lot: string;
  sublot_id: string;
  rm: Record<string, number>;
  ids: { api_lot: string; api_supplier: string; mcc_lot: string; pvp_lot: string };
  recipe: Record<string, number>;
  status: "pending" | "drying_pending" | "locked" | "done";
  ipc_vm: Record<string, number> | null;
  ipc_lab: Record<string, number> | null;
  lab_eta: Num;
}

export interface Alarm {
  id: string;
  run: string;
  unit: string;
  level: string;
  message: string;
  t: number;
  clock: string;
  active: boolean;
}

export interface LiveEvent {
  id: number;
  level: "info" | "warning" | "alarm" | "success" | "ai";
  source: string;
  message: string;
  t: number;
  clock: string;
  batch_no: string | null;
}

export interface HistoryItem {
  batch_no: string;
  gbi: number;
  rft: boolean;
  golden: boolean;
  applied_tweaks: number;
  autopilot: boolean;
  scenario: string;
  disturbances: string[];
  cqa: Record<string, number>;
  kpi: Record<string, number>;
  finished_at: string;
}

export interface LiveState {
  batch: {
    batch_no: string;
    started_at: string;
    t: number;
    clock: string;
    status: "running" | "complete";
    scenario: string;
    env: { ambient_rh: number; tooling_wear: number };
    mgst: { lot_id: string; mgst_ssa: number };
    applied_tweaks: number;
    autopilot_used: boolean;
    disturbances: string[];
    s2_status: string;
    recipe2: Record<string, number>;
  };
  runs: RunMeta[];
  lots: LotState[];
  units: Record<string, UnitState>;
  prediction: Prediction | null;
  qc: {
    revealed: string[];
    cqa: Record<string, number>;
    complete: boolean;
    gbi?: number;
    rft?: boolean;
    kpi?: Record<string, number>;
    golden?: boolean;
  } | null;
  alarms: Alarm[];
  history: HistoryItem[];
  settings: {
    speed: number;
    paused: boolean;
    autopilot: boolean;
    continuous: boolean;
    speeds: number[];
    optimizing: boolean;
  };
  golden_threshold: number;
}
