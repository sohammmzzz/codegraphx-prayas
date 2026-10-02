from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("GB_DATA_DIR", BACKEND_DIR / "data"))
ARTIFACT_DIR = Path(os.environ.get("GB_ARTIFACT_DIR", BACKEND_DIR / "artifacts"))

MASTER_SEED = int(os.environ.get("GB_SEED", "2026"))
HISTORY_START = os.environ.get("GB_HISTORY_START", "2024-10-01")
HISTORY_END = os.environ.get("GB_HISTORY_END", "2026-09-30")

CORS_ORIGINS = [o.strip() for o in os.environ.get(
    "GB_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if o.strip()]
# any port on localhost by default; set e.g. GB_CORS_REGEX='https?://.*' to open it up on a LAN demo
CORS_REGEX = os.environ.get("GB_CORS_REGEX", r"https?://(localhost|127\.0\.0\.1)(:\d+)?")

# Fraction of best batches (by Golden Batch Index, right-first-time only) forming the golden set
GOLDEN_QUANTILE = float(os.environ.get("GB_GOLDEN_QUANTILE", "0.90"))

# Run the live advisor's optimiser in a separate process (recommended); "0" uses a thread (tests)
ADVISOR_PROCESS = os.environ.get("GB_ADVISOR_PROCESS", "1") != "0"
