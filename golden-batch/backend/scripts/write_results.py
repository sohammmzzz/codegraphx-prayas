"""Write the "Results (this build)" sections of README.md and docs/RESEARCH.md from the artifacts.

    python scripts/write_results.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "backend" / "artifacts"
sys.path.insert(0, str(ROOT / "backend"))

from app.domain.spec import CQA_BY_KEY  # noqa: E402


def label(key: str) -> str:
    return CQA_BY_KEY[key].label if key in CQA_BY_KEY else key.replace("_", " ")


def pct(x: float, d: int = 0) -> str:
    return f"{100 * x:.{d}f} %"


def results_markdown() -> str:
    a = json.loads((ART / "analysis.json").read_text())
    card = json.loads((ART / "model_card.json").read_text())
    s, bt, g = a["summary"], a["backtest"], a["golden"]
    chain = card["chain"]
    fp = a["fingerprint"]
    seps = sorted(fp["materials"] + fp["parameters"] + fp["ipc"], key=lambda w: -w["ks"])[:5]
    drivers = a["drivers"][:6]
    rec = g["recipe"]
    lines = [
        "| | |",
        "|---|---|",
        f"| History | {s['n_batches']} batches ({s['period'][0]} → {s['period'][1]}), {s['n_sublots']:,} sub-lots, "
        f"{s['n_lots']} raw-material lots |",
        f"| Right first time | {pct(s['rft_rate'], 1)} ({s['n_rejected']} rejected; most often "
        + ", ".join(f"{label(k)} ({v})" for k, v in list(s["oos_by_cqa"].items())[:3]) + ") |",
        f"| Golden set | {g['count']} batches, GBI ≥ {g['threshold']:.1f}; reference golden batch "
        f"{g['reference']['batch_no']} (GBI {g['reference']['gbi']:.1f}) |",
        f"| Median GBI | all {s['median_gbi_all']:.1f} · released {s['median_gbi_released']:.1f} · golden "
        f"{s['median_gbi_golden']:.1f} |",
        f"| Pre-batch GBI prediction (hold-out, {card['split']['test_batches']} batches) | Spearman "
        f"{card['gbi']['spearman']:.2f}, R² {card['gbi']['r2_released']:.2f} on released batches, MAE "
        f"{card['gbi']['mae_released']:.1f} |",
        "| Pre-batch CQA prediction (hold-out R²) | "
        + ", ".join(f"{label(k)} {chain[k]['r2']:.2f}" for k in
                    ("dissolution", "hardness", "friability", "content_uniformity", "disintegration",
                     "water_content", "impurity_4ap")) + " (assay is test noise) |",
        f"| IIoT soft sensor | granule LOD R² {card['vm']['granule_lod']['test']['r2']:.2f} vs "
        f"{card['stage1']['granule_lod']['test']['r2']:.2f} from setpoints alone |",
        f"| **Closed-loop backtest** ({bt['n']} held-out batches re-run in the digital twin) | mean GBI "
        f"**{bt['as_run']['mean_gbi']:.1f}** as produced → **{bt['static_golden']['mean_gbi']:.1f}** with the static "
        f"golden recipe → **{bt['advisor']['mean_gbi']:.1f}** with the advisor; golden-class rate "
        f"{pct(bt['as_run']['golden_rate'])} → {pct(bt['static_golden']['golden_rate'])} → "
        f"**{pct(bt['advisor']['golden_rate'])}**; right first time {pct(bt['as_run']['rft_rate'])} → "
        f"{pct(bt['advisor']['rft_rate'])}; {pct(bt['improved_rate'])} of batches improved |",
        "",
        "What the analysis says about this product:",
        "",
        "* **Strongest golden-vs-other separators** (Kolmogorov–Smirnov): "
        + ", ".join(f"{w['label']} ({w['ks']:.2f})" for w in seps) + ".",
        "* **Biggest model drivers of the GBI** (permutation sensitivity): "
        + ", ".join(d["label"] for d in drivers) + ".",
        "* **Static golden recipe** (median golden setpoints): "
        + ", ".join(f"{k.replace('_', ' ')} {v}" for k, v in rec.items()) + ". It is close to the current master "
        "batch record. Copying it barely helps, because what made those batches golden was largely their raw "
        "materials and conditions. The advisor's batch-specific recipes are what lift the outcome.",
    ]
    return "\n".join(lines)


def inject(path: Path, md: str) -> None:
    text = path.read_text()
    block = f"<!-- RESULTS -->\n{md}\n<!-- /RESULTS -->"
    if "<!-- /RESULTS -->" in text:
        text = re.sub(r"<!-- RESULTS -->.*?<!-- /RESULTS -->", lambda _: block, text, flags=re.S)
    else:
        text = text.replace("<!-- RESULTS -->", block)
    path.write_text(text)


if __name__ == "__main__":
    md = results_markdown()
    for p in (ROOT / "README.md", ROOT / "docs" / "RESEARCH.md"):
        inject(p, md)
        print("updated", p)
