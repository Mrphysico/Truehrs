"""Unit tests for cosine similarity matching and runner-up margin logic."""

from __future__ import annotations

from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from config import load_config
from recognizer import FaceRecognizer


def _load_recognizer() -> FaceRecognizer:
    cfg = load_config()
    return FaceRecognizer(
        detector_path=cfg.detector_model,
        recognizer_path=cfg.recognizer_model,
        cosine_threshold=0.363,
        min_score_margin=0.08,
    )


def test_matching_accepts_clear_winner() -> None:
    rec = _load_recognizer()
    gallery = {
        "user-a": [np.array([1.0, 0.0, 0.0], dtype=np.float32)],
        "user-b": [np.array([0.0, 1.0, 0.0], dtype=np.float32)],
    }
    res = rec.match(np.array([0.95, 0.05, 0.0], dtype=np.float32), gallery)
    assert res.is_match is True
    assert res.name == "user-a"
    assert res.margin >= 0.08


def test_matching_rejects_ambiguous_runner_up() -> None:
    rec = _load_recognizer()
    gallery = {
        "user-a": [np.array([1.0, 0.0], dtype=np.float32)],
        "user-b": [np.array([0.99, 0.14], dtype=np.float32)],
    }
    res = rec.match(np.array([1.0, 0.05], dtype=np.float32), gallery)
    assert res.is_match is False
    assert res.name == "Unknown"


def test_matching_rejects_below_threshold() -> None:
    rec = _load_recognizer()
    gallery = {
        "user-a": [np.array([1.0, 0.0], dtype=np.float32)],
    }
    res = rec.match(np.array([0.2, 0.98], dtype=np.float32), gallery)
    assert res.is_match is False
    assert res.name == "Unknown"
