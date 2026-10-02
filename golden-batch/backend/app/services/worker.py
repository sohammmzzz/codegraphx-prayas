"""Advisor optimisation in a separate process.

Differential evolution is CPU-bound Python; running it in a thread would compete with the
live simulation loop for the GIL and slow both down. A single spawned worker process
loads the model once and serves optimisation requests.
"""
from __future__ import annotations

import os
import threading
import time

_OPT = None


def _exit_with_parent(parent: int) -> None:
    """Never outlive the API server, even if it is killed without a clean shutdown."""
    while True:
        time.sleep(2.0)
        if os.getppid() != parent:
            os._exit(0)


def init(model_path: str, golden_recipe: dict) -> None:
    global _OPT
    import joblib

    from ..analytics.optimizer import RecipeOptimizer

    threading.Thread(target=_exit_with_parent, args=(os.getppid(),), daemon=True).start()
    _OPT = RecipeOptimizer(joblib.load(model_path), golden_recipe)


def optimize(ctx, maxiter: int = 30) -> dict:
    return _OPT.optimize(ctx, maxiter=maxiter)


def ping() -> bool:
    return _OPT is not None
