# Golden Batch — research notes and design rationale

> **Scope.** These notes summarise the methods behind "golden batch" analysis in batch
> manufacturing and explain how they were combined into this project: a simulated two-stage
> tablet process, a golden-batch analysis, ML quality models, a recipe optimiser, and a live
> control-room simulation. Live web search was not available while this was written, so the
> literature below is cited from established, widely used sources. Check exact bibliographic
> details before citing them formally.

---

## 1. What a "golden batch" is

In batch manufacturing (pharmaceuticals, biologics, specialty chemicals, food and beverage) the *golden batch* is
the reference for "how a perfect batch looks". The term covers three increasingly useful ideas:

| Level | Definition | Strength | Weakness |
|---|---|---|---|
| **Single golden batch** | The one historical batch with ideal quality, yield and cycle time; its setpoints and sensor trajectories become the reference. | Simple, intuitive, easy to communicate. | One batch carries its own random luck and its own raw materials. Copying its settings does not reproduce its result. |
| **Golden profile / envelope** | A statistical reference built from the *set* of good batches: windows for every input, and time-aligned sensor envelopes (median ± bands, or mean ± k·σ), monitored with multivariate statistics. | Robust to single-batch noise; supports real-time deviation detection. | Still descriptive. It says *what* golden batches looked like, not *why*, and it penalises deliberate improvements. |
| **Adaptive golden recipe** | A model of *why* batches become golden (raw materials × process → quality). It prescribes, for each new batch and its actual raw materials, the setpoints that maximise the probability of a golden outcome, and updates them as the batch progresses. | Turns analysis into decisions, handles raw-material variability, and quantifies uncertainty. | Needs enough data variety; must stay inside the model's validated experience. |

This project implements all three, and shows quantitatively (closed-loop backtest, §8) why the third matters.

### 1.1 Regulatory and standards context

* **ISA-88 (IEC 61512)** — batch control: the procedural model (procedure → unit procedure → operation → phase), recipe
  types, and the idea that phase parameters are *latched* when a phase starts. The live engine follows this. A sub-lot's
  dryer setpoints can still change while it is being granulated, but not once drying has started.
* **ISA-95 (IEC 62264)** — enterprise/MES integration, including material **genealogy**, which traces raw-material
  lots → intermediate lots → finished batch. Here three granulation sub-lots carry the same batch number into Stage 2.
* **ICH Q8(R2) / Q9 / Q10** — Quality by Design: critical **material** attributes (CMA) and critical **process**
  parameters (CPP) drive critical **quality** attributes (CQA). The golden batch has exactly these three facets.
* **FDA PAT guidance (2004)** — process analytical technology: in-line NIR moisture and blend uniformity, and the
  soft-sensor idea used here.
* **FDA Process Validation guidance (2011), Stage 3 — Continued Process Verification**: ongoing statistical monitoring
  of CPPs and CQAs, the regulatory home of golden-batch monitoring.

---

## 2. Batch data and its structure

Batch data are three-way: **batches × variables × time**, plus batch-level tables (raw-material attributes, setpoints,
in-process controls, final quality). Three practical problems dominate.

1. **Unequal durations.** Spray time depends on binder amount and rate, drying time on humidity and airflow. Raw time
   cannot be compared directly. Common remedies:
   * an **indicator variable** (a monotonic process variable used as the time axis), e.g. cumulative liquid added or
     moisture removed;
   * **Dynamic Time Warping** (Kassidas, MacGregor & Taylor, 1998, *AIChE J.*);
   * **phase/landmark alignment**: segment by known events and stretch each segment linearly (landmark registration
     from functional data analysis, Ramsay & Silverman).
   *Used here:* piecewise-linear landmark registration onto a 0–100 % maturity axis, using known sub-phase boundaries
   (end of dry-mix, end of spray, end of wet massing, critical-moisture point, drying endpoint, press set-up).
   It is deterministic, interpretable, and works online.
2. **Unfolding.** *Batch-wise* unfolding, one row per batch (Nomikos & MacGregor, 1994 *AIChE J.*; 1995
   *Technometrics*), gives whole-trajectory models that are ideal for end-of-batch prediction. Online use, though,
   requires imputing the future. *Variable-wise / observation-level* unfolding, one row per time point (Wold,
   Kettaneh, Fridén & Holmberg, 1998, *Chemom. Intell. Lab. Syst.*), handles incomplete batches naturally. *Used
   here:* observation-level models for online monitoring and batch-level summary features for quality prediction.
3. **Multi-stage genealogy.** Several upstream units or lots feed one downstream batch. Multiblock and hierarchical
   latent-variable models (Westerhuis, Kourti & MacGregor, 1998, *J. Chemometrics*), and the general practice of
   modelling each stage and passing intermediate-quality variables forward, motivate the **two-stage hierarchical
   model** used here (§5).

---

## 3. Scoring batches and identifying the golden set

### 3.1 Desirability and the Golden Batch Index

Multiple CQAs with different units and spec types are combined with **Derringer–Suich desirability functions**
(Derringer & Suich, 1980, *J. Quality Technology*). Each response y maps to d(y) ∈ [0, 1]:

* target-is-best: d = (y − L)/(T − L) below target, (U − y)/(U − T) above, 0 outside [L, U]
* larger-is-better: rises linearly from 0 at L to 1 at T
* smaller-is-better: falls linearly from 1 at T to 0 at U

The overall quality desirability is the **weighted geometric mean**, so a single out-of-spec attribute drives it to
zero. A golden batch must be right first time on everything. Operational performance (yield, cycle time) is folded in
with a smaller weight:

```
GBI = 100 · D_quality^0.8 · D_ops^0.2        (0 if any CQA is out of specification)
```

Weights used: assay, dissolution and content uniformity × 2 (efficacy/safety); 4-aminophenol × 1.5; others × 1.
These are business decisions to agree with QA. For optimisation, a *soft* desirability (an exponential tail outside
spec instead of a hard zero) keeps the objective informative for infeasible candidates.

### 3.2 Golden set and fingerprint

Golden set = batches that are **right first time**, have **no recorded deviation** (equipment events would otherwise
"explain" their luck), and score in the **top decile of GBI**. The highest of them is the *reference golden batch*.

For every raw-material attribute, process parameter and IPC, the golden P5–P95 window is compared with the whole history
using a two-sample **Kolmogorov–Smirnov** statistic and a robust effect size (median difference / IQR). The result is
the univariate *golden fingerprint* on the three facets: raw materials · process · quality.

---

## 4. Golden envelopes and multivariate monitoring

### 4.1 Envelopes

After alignment, the golden envelope of each signal is its per-maturity-point median and 5/25/75/95th percentiles
over the golden batches. These are shown in every IIoT chart.

### 4.2 Why a fixed envelope is not enough

A fixed envelope learned from past golden batches flags every *deliberate* recipe change as a deviation. In this
project the advisor routinely recommends less binder or a shorter lubrication time than historical practice, so a
fixed envelope raised about nine alarms per batch on perfectly good batches. The monitoring is therefore made
**recipe-adaptive**:

* the *expected trajectory* of each phase is predicted from its **setpoints and raw materials** with a multi-output
  ridge regression, trained on deviation-free historical batches;
* residuals (actual − expected) are auto-scaled per maturity point, and an **observation-level PCA** is fitted to them;
* each live observation is scored with **Hotelling's T²** inside the model plane and the **SPE / Q statistic** off it,
  with 99 % limits from the F-distribution (T²) and Box's (1954) scaled-χ² approximation for SPE
  (cf. Jackson & Mudholkar, 1979, *Technometrics*);
* contribution analysis (per-variable shares of T² and SPE) names the signals responsible.

Equipment faults (nozzle blockage, heater degradation, fan degradation, punch wear) and environmental upsets appear as
residuals. Deliberate setpoint changes do not.

---

## 5. Predicting quality: the two-stage hierarchical model

The model mirrors the process genealogy:

```
Stage-1 model (one row per granulation sub-lot, ~1,800 rows)
  raw-material CMAs of that sub-lot + process-air humidity + 6 granulation/drying CPPs
    → 7 IPCs: granule LOD, D50, fines, bulk density, API homogeneity, drying time, yield

Stage-2 model (one row per batch, ~600 rows)
  mean and between-lot spread of the three sub-lots' IPCs + thermal history
  + batch raw-material view + Mg-stearate SSA + humidity + 4 blending/compression CPPs
  + engineered lubrication features (blend revolutions, lubricant exposure)
    → 8 CQAs + batch yield + cycle time

IIoT soft sensor (one row per sub-lot)
  sensor signatures (end-point impeller power, spray profile, drying time, final NIR moisture, exhaust RH peak,
  filter ΔP, mill load …) + raw materials → sub-lot IPC, available when drying ends,
  before the lab results come back
```

**Model selection.** For each target, PLS (the chemometrics baseline), a quadratic response-surface ridge model,
histogram gradient boosting and, for the ~600-row batch model, an ARD Gaussian process (Rasmussen & Williams, 2006)
are compared by 5-fold cross-validated RMSE on the training period. The best is kept. The GP wins most Stage-2 targets:
it is smooth, data-efficient and captures the curvature the optimiser needs (e.g. the lubrication optimum).

**Validation is chronological.** Models are trained on the first 80 % of batches and tested on the last 20 %, as they
would be used in practice, across a recipe change and raw-material drift. The **chained** pre-batch prediction
(Stage 1 → Stage 2, no sub-lot made yet) is evaluated separately from the Stage-2 model with measured IPC.

**Uncertainty.** Each target carries the residual SD of its chosen model (out-of-fold for Stage 1 and Stage 2; on
the hold-out period for the chained prediction). This gives 95 % intervals and **P(all CQAs in spec)**.

**Applicability domain.** The mean distance to the five nearest historical observations in standardised input space,
relative to its own 95th percentile in the history, measures how far a candidate recipe is from the model's
experience.

---

## 6. Prescribing the golden recipe: the advisor

Given everything fixed for the batch in hand (raw-material lots, humidity, sub-lots already made with their measured or
soft-sensor IPC, phases already latched), the advisor optimises the *remaining* setpoints:

```
maximise  ln(GBI_soft/100) + 0.6·ln P(all CQAs in spec)
          − 0.05·Σ(Δ/span)²                       (prefer small, practical tweaks)
          − 3·max(0, support − 1)²                (stay inside proven experience)
```

* **Differential evolution** (Storn & Price, 1997), vectorised over the population. The surrogate is cheap, so about
  3,000 evaluations take about 2 s. The search is seeded with the current recipe, the golden recipe and perturbations
  of them.
* Setpoints are rounded to instrument steps. Tweaks below about 3 % of range are dropped, then **greedy
  sparsification** removes the least valuable tweak until every remaining one is worth ≥ 0.6 % GBI. Operators get
  3–5 meaningful changes rather than ten cosmetic ones.
* Each tweak is explained by its marginal effect on each CQA ("reduce lubrication blend time by 3.2 min — improves
  dissolution 94.3 → 97.8 %").
* It works as **feed-forward control between stages**. When sub-lot A is made (soft-sensor IPC immediately, lab IPC
  later), its measured properties replace the prediction and the recipe for B, C and Stage 2 is re-optimised. This is
  the latent-variable "optimisation of batch operating policies" idea (e.g. García-Muñoz, MacGregor and co-workers)
  realised with a hierarchical ML surrogate.

---

## 7. The simulated product (digital twin)

No real plant data were available, so a semi-empirical process model generates the history. The ML layer never imports
it: it sees only CoAs, setpoints, IIoT, IPC and QC.

**Product:** Paracetamol 500 mg immediate-release tablets (650 mg). Each batch is **3 granulation sub-lots of 150 kg**
(A, B, C), each passing through high-shear wet granulation → fluid-bed drying → cone milling. The three are combined
under **one batch number** for lubrication blending → rotary compression (55 stations, ~690k tablets) → QC release.

| Facet | Variables |
|---|---|
| Raw materials (7 CMAs) | API D50, API water, API assay, API bulk density (two API suppliers), MCC LOD, Povidone K-value, Mg-stearate specific surface area. Lots are consumed sequentially, so sub-lots of one batch can use different lots. |
| Process (10 CPPs) | Stage 1: binder liquid amount, spray rate, impeller speed, wet massing time, dryer inlet temperature, airflow. Stage 2: lubrication blend time, blender speed, compression force, turret speed. |
| IPC | Granule LOD, D50, fines, bulk density, API RSD, drying time, sub-lot yield; blend RSD, weight RSD, ejection force, capping. |
| Quality (8 CQAs) | Assay, dissolution Q30, hardness, friability, content-uniformity AV (USP <905>), disintegration, water (KF), 4-aminophenol. |
| IIoT (27 signals) | Granulator: impeller speed/power/torque, chopper, spray rate, liquid added, product temperature. Dryer: inlet/bed/exhaust temperature, exhaust RH, airflow, NIR moisture, filter ΔP. Mill speed and load. Blender speed, revolutions, NIR blend RSD. Press: turret speed, main/pre-compression force, tablet weight, ejection force, IPC hardness, vibration, tablets produced. |

Key mechanisms (coefficients invented, directions taken from pharmaceutical practice):

* **Granule growth** is driven by effective liquid saturation. Wet MCC and wet API absorb less binder, so they act as
  extra liquid. Mixing energy (impeller speed^1.5 × time) and binder viscosity (K-value) add to growth, with a surge on
  over-wetting. A high spray rate relative to shear (the binder-to-shear ratio) causes local over-wetting, lumps and
  poor API distribution.
* **Fluid-bed drying** to a bed-temperature endpoint: residual moisture depends on inlet temperature, airflow, humidity
  and granule size. Drying time follows a falling-rate law. **4-aminophenol** forms faster at high temperature and
  moisture (thermal/hydrolytic degradation).
* **Lubrication**: extent scales with √(blend revolutions) × Mg-stearate SSA. Over-lubrication forms a hydrophobic
  film, giving softer tablets, slower disintegration and dissolution. Under-lubrication raises ejection force and gives
  poor blend uniformity.
* **Compaction**: Ryshkewitch-type saturation of hardness with dwell-time-corrected force. Moisture acts as a
  plasticiser with an optimum. Dense granules compact worse. Capping risk rises at high force and speed with dry granules.
* **Content uniformity**: USP <905> acceptance value from blend RSD, tablet-weight RSD (turret speed, fines) and
  between-sub-lot heterogeneity, which is why the three sub-lots matter.
* **History realism**: MBR v1.0 → v1.1 recipe change (Dec 2025), a 2-month DoE campaign, operator fine-tuning and
  rules of thumb, operator feedback between sub-lots, equipment events (nozzle blockage, heater/fan degradation), punch
  wear, seasonal (monsoon) humidity, two API suppliers.
* **Common random numbers**: every random draw is keyed by (seed, step), so a batch can be replayed exactly or re-run
  with different setpoints and identical "luck". This is the basis of the fair counterfactual backtest.

---

## 8. Results (this build)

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

## 9. From demo to plant: what changes with real data

1. **Data contracts.** Replace the simulator with MES/LIMS exports (genealogy, setpoints, IPC, QC) and historian
   exports (IIoT tags via OPC UA/OSIsoft PI or similar). The CSV schemas in `backend/data/` are the contract; the
   trajectory alignment needs phase/step events from the batch execution system.
2. **More variety, not just more data.** Optimisation needs variation in the inputs. Historical DoE and
   characterisation runs are invaluable. Where they are missing, use Bayesian optimisation or small designed
   experiments inside the design space.
3. **Governance (GMP).** Start in advisory mode (operators accept tweaks, as in this UI), document the model per
   GAMP 5 / computer software assurance, version and validate models, and put recipe changes through change control.
4. **Monitoring the model itself.** Track the applicability-domain score and prediction errors over time, and
   retrain on a schedule. Consider conformal prediction for distribution-free intervals.
5. **Richer models.** Batch-wise MPCA/MPLS for end-of-batch prediction from partial trajectories, DTW alignment when
   landmarks are unreliable, and physics-informed hybrid models where mechanistic knowledge exists.

---

## References (classic sources)

* Box, G.E.P. (1954). Some theorems on quadratic forms applied in the study of analysis of variance problems. *Annals of Mathematical Statistics*.
* Derringer, G. & Suich, R. (1980). Simultaneous optimization of several response variables. *Journal of Quality Technology*.
* Hotelling, H. (1947). Multivariate quality control. In *Techniques of Statistical Analysis*.
* Jackson, J.E. & Mudholkar, G.S. (1979). Control procedures for residuals associated with principal component analysis. *Technometrics*.
* Kassidas, A., MacGregor, J.F. & Taylor, P.A. (1998). Synchronization of batch trajectories using dynamic time warping. *AIChE Journal*.
* Kourti, T. & MacGregor, J.F. (1995). Process analysis, monitoring and diagnosis using multivariate projection methods. *Chemometrics and Intelligent Laboratory Systems*.
* Nomikos, P. & MacGregor, J.F. (1994). Monitoring batch processes using multiway principal component analysis. *AIChE Journal*.
* Nomikos, P. & MacGregor, J.F. (1995). Multivariate SPC charts for monitoring batch processes. *Technometrics*.
* Nomikos, P. & MacGregor, J.F. (1995). Multi-way partial least squares in monitoring batch processes. *Chemometrics and Intelligent Laboratory Systems*.
* Rasmussen, C.E. & Williams, C.K.I. (2006). *Gaussian Processes for Machine Learning*. MIT Press.
* Ramsay, J.O. & Silverman, B.W. (2005). *Functional Data Analysis*. Springer.
* Storn, R. & Price, K. (1997). Differential evolution — a simple and efficient heuristic for global optimization over continuous spaces. *Journal of Global Optimization*.
* Westerhuis, J.A., Kourti, T. & MacGregor, J.F. (1998). Analysis of multiblock and hierarchical PCA and PLS models. *Journal of Chemometrics*.
* Wold, S., Kettaneh, N., Fridén, H. & Holmberg, A. (1998). Modelling and diagnostics of batch processes and analogous kinetic experiments. *Chemometrics and Intelligent Laboratory Systems*.
* ICH Q8(R2) Pharmaceutical Development; ICH Q9 Quality Risk Management; ICH Q10 Pharmaceutical Quality System.
* U.S. FDA (2004). *PAT — A Framework for Innovative Pharmaceutical Development, Manufacturing, and Quality Assurance*.
* U.S. FDA (2011). *Process Validation: General Principles and Practices*.
* ANSI/ISA-88 (IEC 61512) Batch Control; ANSI/ISA-95 (IEC 62264) Enterprise-Control System Integration.
