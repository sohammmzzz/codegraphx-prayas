# Golden Batch — analysis, ML advisor and live digital twin

End-to-end **golden batch** system for a two-stage pharmaceutical tablet process:

* **Digital twin**: a semi-empirical process simulator that generates two years of plant history, with raw-material
  lots, setpoints, IIoT time series, in-process controls and QC results.
* **Golden batch analysis**: Golden Batch Index, golden set, a fingerprint on three facets (raw materials · process ·
  quality), time-aligned golden IIoT envelopes, drivers, response curves and correlations.
* **ML**: a two-stage hierarchical quality model that mirrors the genealogy (3 sub-lots → 1 batch), an IIoT soft
  sensor, and recipe-adaptive T²/SPE monitoring.
* **Golden Batch Advisor**: an optimiser that suggests the tweaks to the 10 tunable parameters that take *this*
  batch, with *its* raw materials, to the golden batch. It re-optimises as the batch progresses and can run on
  autopilot.
* **Control room**: a Next.js app with an animated 2D plant, live sensor streams against the golden envelope,
  alarms, disturbances, the advisor, and analysis/validation pages.
* **Backend**: FastAPI (REST and WebSocket).

![Control room](docs/screenshots/control-room.jpg)

> The research notes behind the design (golden batch theory, alignment, MSPC, desirability, hierarchical
> modelling, optimisation, validation) are in **[docs/RESEARCH.md](docs/RESEARCH.md)**.

---

## The product and the process

**Paracetamol 500 mg tablets.** Every batch is made in two stages:

```
              ┌──── Stage 1 (×3 sub-lots: A, B, C — pipelined across units) ────┐
raw-material  │ high-shear wet granulation → fluid-bed drying → cone milling      │   one batch number
lots ────────▶│ IPC per sub-lot: granule LOD, D50, fines, density, API RSD …      │──▶ Stage 2: lubrication
(API, MCC,    └───────────────────────────────────────────────────────────────────┘    blending → rotary
 PVP, MgSt)                                                                             compression → QC release
```

| Facet | Variables |
|---|---|
| **Raw materials** (CMA) | API D50, API water, API assay, API bulk density, MCC LOD, Povidone K-value, Mg-stearate surface area (+ process-air humidity) |
| **Process** (10 tunable CPPs) | Stage 1: binder liquid amount, binder spray rate, impeller speed, wet massing time, dryer inlet air temp, airflow. Stage 2: lubrication blend time, blender speed, main compression force, turret speed |
| **Quality** (8 CQAs) | Assay, dissolution Q30, hardness, friability, content uniformity AV, disintegration, water content, 4-aminophenol |
| **IIoT** (27 signals) | Granulator, dryer, mill, blender and press sensors sampled every 5 s – 2 min |

---

## Quick start

Requirements: Python ≥ 3.11 and Node ≥ 20 (developed with Python 3.11 and Node 22). Pre-built data and models are committed, so no training is needed to
run the app.

```bash
# 1 — backend (FastAPI on :8000)
cd golden-batch/backend
pip install -r requirements.txt
uvicorn app.main:app --port 8000

# 2 — frontend (Next.js on :3000), in a second terminal
cd golden-batch/frontend
npm install
npm run dev
# open http://localhost:3000
```

The frontend talks to `http://localhost:8000` by default. Set `NEXT_PUBLIC_API_URL` (see `frontend/.env.example`) to
point it elsewhere. To serve the API to a browser on another machine, also set `GB_CORS_REGEX` on the backend.

### Rebuild data and models from scratch

```bash
cd golden-batch/backend
python -m app.pipeline          # full build, ~10 min: history → golden analysis → models → backtest
python -m app.pipeline --fast   # same, with a shorter backtest
pytest                          # 21 tests: simulator, analytics, models, optimiser, API, WebSocket, live engine
```

Everything is deterministic (`GB_SEED`, default 2026).

---

## What you can do in the UI

| Page | What it shows |
|---|---|
| **Control room** `/` | Live digital twin of the line, batch after batch. Animated plant (impeller speed, spray, fluidised bed, turret …); live IIoT charts per unit against the **golden envelope** and the **expected trajectory for the current recipe**; Hotelling T² / SPE charts; the **Golden Batch Advisor** (predicted GBI, CQA bullets with 95 % intervals, suggested tweaks, *Apply* / *Apply all* / **Autopilot**); editable setpoints that latch when each phase starts; batch genealogy with soft-sensor and lab IPC; the event and alarm log. Controls: pause, speed 0.5–20×, new batch with a raw-material scenario, and **disturbance injection** (nozzle blockage, heater or fan degradation, punch wear, humid weather, wet/coarse API lot, wet MCC, high-SSA Mg stearate). |
| **Golden analysis** `/analysis` | GBI over two years (DoE campaign and recipe change visible), the **golden fingerprint** on three facets, golden IIoT profiles (overlay any batch), drivers, response curves, CQA distributions with Cpk, correlation map, segments. |
| **Batch records** `/batches`, `/batches/[id]` | Every batch: genealogy, QC vs spec, setpoint → actual vs golden window, replayed IIoT trajectories vs golden envelope, and *"what would the advisor have done?"*, which re-runs the batch in the digital twin with the advisor's recipe. |
| **Recipe advisor** `/advisor` | What-if studio: pick raw materials (presets: monsoon, coarse API …), move the 10 parameters, see predicted CQAs live, **optimise for these materials**, and **validate on the digital twin** (5 replicates). |
| **Model & validation** `/model` | Closed-loop backtest, pre-batch predicted vs actual, model selection per target (PLS, quadratic ridge, gradient boosting, Gaussian process), soft-sensor accuracy, monitoring models. |
| **Methodology** `/methodology` | How it works, step by step. |

| Golden analysis | Recipe advisor |
|---|---|
| ![Golden analysis](docs/screenshots/golden-analysis.jpg) | ![Recipe advisor](docs/screenshots/recipe-advisor.jpg) |
| **Batch record** | **Model & validation** |
| ![Batch record](docs/screenshots/batch-record.jpg) | ![Model and validation](docs/screenshots/model-validation.jpg) |

---

## Results (this build)

<!-- RESULTS -->
| | |
|---|---|
| History | 596 batches (2024-10-01 → 2026-09-30), 1,788 sub-lots, 544 raw-material lots |
| Right first time | 93.5 % (39 rejected; most often Hardness (29), Friability (11), 4-Aminophenol (5)) |
| Golden set | 45 batches, GBI ≥ 80.7; reference golden batch PCM-2601-010 (GBI 87.1) |
| Median GBI | all 72.2 · released 73.1 · golden 83.3 |
| Pre-batch GBI prediction (hold-out, 119 batches) | Spearman 0.92, R² 0.82 on released batches, MAE 2.1 |
| Pre-batch CQA prediction (hold-out R²) | Dissolution Q30 0.84, Hardness 0.76, Friability 0.65, Content uniformity AV 0.76, Disintegration time 0.89, Water content 0.91, 4-Aminophenol 0.97 (assay is test noise) |
| IIoT soft sensor | granule LOD R² 0.92 vs 0.84 from setpoints alone |
| **Closed-loop backtest** (119 held-out batches re-run in the digital twin) | mean GBI **74.0** as produced → **76.2** with the static golden recipe → **84.3** with the advisor; golden-class rate 17 % → 20 % → **82 %**; right first time 99 % → 100 %; 100 % of batches improved |

What the analysis says about this product:

* **Strongest golden-vs-other separators** (Kolmogorov–Smirnov): Mg stearate surface area (0.59), Lubrication blend time (0.45), Dryer inlet air temp (0.44), Sub-lot yield (0.32), Povidone K-value (0.28).
* **Biggest model drivers of the GBI** (permutation sensitivity): Mg stearate surface area, Dryer inlet air temp, Lubrication blend time, Binder liquid amount, Process air humidity, MCC loss on drying.
* **Static golden recipe** (median golden setpoints): binder liquid 25.8, spray rate 3.4, impeller speed 141.0, wet massing time 4.9, inlet air temp 66.5, airflow 950.0, blend time 6.5, blender speed 12.0, compression force 17.1, turret speed 50.0. It is close to the current master batch record. Copying it barely helps, because what made those batches golden was largely their raw materials and conditions. The advisor's batch-specific recipes are what lift the outcome.
<!-- /RESULTS -->

---

## Architecture

```
golden-batch/
├── backend/                         FastAPI + simulation + analytics (Python)
│   ├── app/
│   │   ├── domain/spec.py           single source of truth: product, CMAs, CPPs, IPC, CQAs, IIoT signals
│   │   ├── sim/                     the digital twin (never imported by the ML layer)
│   │   │   ├── process.py           granulation, drying, milling, blending, compression, QC, scheduling
│   │   │   ├── iiot.py              sensor trajectories per phase + IIoT feature extraction
│   │   │   ├── rawmaterials.py      suppliers, lots, seasonal humidity
│   │   │   ├── history.py           2-year history: MBR versions, DoE, operators, events, genealogy
│   │   │   └── replay.py            exact replay and counterfactual re-runs of recorded batches
│   │   ├── analytics/
│   │   │   ├── desirability.py      Derringer–Suich desirability, Golden Batch Index
│   │   │   ├── golden.py            golden set, fingerprint windows, golden recipe, Cpk
│   │   │   ├── monitoring.py        landmark alignment, envelopes, recipe-adaptive T²/SPE monitor
│   │   │   ├── features.py          Stage-1 / Stage-2 / soft-sensor feature definitions
│   │   │   ├── models.py            model zoo, CV selection, hierarchical model, uncertainty, applicability domain
│   │   │   ├── training.py          chronological train/test, chained evaluation, model card
│   │   │   ├── optimizer.py         differential-evolution recipe advisor with ISA-88 latching
│   │   │   └── insights.py          drivers, response curves, correlations
│   │   ├── services/
│   │   │   ├── store.py             loads data/artifacts; batch queries; counterfactual advice
│   │   │   ├── live.py              live engine: pipelined units, splicing re-plans, alarms, autopilot
│   │   │   └── worker.py            advisor optimisation in a separate process
│   │   ├── api/routes.py            REST + /ws/live
│   │   ├── pipeline.py              build: data → analysis → models → backtest → artifacts
│   │   └── main.py                  FastAPI app
│   ├── data/                        batches.csv, sublots.csv, lots.csv (the plant database)
│   ├── artifacts/                   model.joblib, monitors.joblib, analysis.json, envelopes.json, model_card.json
│   └── tests/
├── frontend/                        Next.js 16 (App Router) + Tailwind 4 + d3-scale/shape (SVG charts)
│   ├── app/                         pages: control room, analysis, batches, advisor, model, methodology
│   ├── components/plant/            animated 2D process flow diagram
│   ├── components/live/             top bar, advisor, unit focus, genealogy, recipe, event log
│   ├── components/charts/           Plot, Trajectory (golden envelope), Gauge, Bullet, Histogram, Heatmap …
│   └── lib/                         API client, live WebSocket hook, types
└── docs/RESEARCH.md                 research notes & design rationale
```

### API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/meta` | product definition, parameters, specs, phases/signals, golden recipe |
| GET | `/api/analysis` | golden set, fingerprint, CQA statistics, drivers, response curves, correlations, backtest |
| GET | `/api/envelopes` | golden IIoT envelopes per phase/signal (101-point maturity grid) |
| GET | `/api/model-card` | model selection, hold-out metrics, predicted-vs-actual data |
| GET | `/api/batches` | batch list (`status`, `golden`, `q`, `sort`, `order`, `limit`, `offset`) |
| GET | `/api/batches/{id}` | batch record, sub-lots, raw-material lots, desirabilities |
| GET | `/api/batches/{id}/trajectories` | replayed IIoT trajectories aligned to the maturity grid |
| GET | `/api/batches/{id}/advice` | advisor recipe for the batch + digital-twin counterfactual |
| POST | `/api/predict` | predicted CQAs / GBI / P(in spec) for raw materials + recipe |
| POST | `/api/optimize` | recommended recipe and tweaks for given raw materials |
| POST | `/api/simulate` | run the digital twin (ground truth) for given raw materials + recipe |
| WS | `/ws/live` | live control room: `snapshot`, then `tick` / `state` / `advice` / `event`; commands `pause`, `resume`, `speed`, `autopilot`, `continuous`, `apply_tweaks`, `set_param`, `inject`, `new_batch`, `recompute` |

Interactive API docs: `http://localhost:8000/docs`.

---

## Using real plant data

The simulator only produces data; analytics and models consume the CSV schema in `backend/data/`.

1. Export your batches to the same columns: genealogy (`batch_no`, `sublot_id`, lot IDs), raw-material attributes,
   setpoints (`sp_*`) and as-executed parameters, IPC and QC.
2. Provide historian trajectories per phase, with phase-step timestamps for alignment. `services/store.py` currently
   replays them from the simulator, so swap in a historian reader there.
3. Edit `domain/spec.py` (variables, specs, desirability weights) and run `python -m app.pipeline`.

See [docs/RESEARCH.md §9](docs/RESEARCH.md) for the governance and validation path in a GMP setting.

---

## Notes

* All data are simulated. The process equations are plausible but invented; no real product, plant or company is
  represented.
* Supplier names are generic ("Supplier A/B"); lot and batch numbers are synthetic.
