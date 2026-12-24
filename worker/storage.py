"""Local embedding storage for Phase 1 (JSON file)."""

from __future__ import annotations

from abc import ABC, abstractmethod
import json
import os
from pathlib import Path
import tempfile

import numpy as np

SCHEMA_VERSION = 1


class StorageError(Exception):
    """Raised when local embedding storage cannot be read or written."""


class FaceStore(ABC):
    """Interface for embedding stores (JSON locally in Phase 1, synced from Node later)."""

    @abstractmethod
    def load_all(self) -> dict[str, list[np.ndarray]]:
        """Return mapping of identity label -> list of embedding vectors."""

    @abstractmethod
    def add_embedding(self, name: str, embedding: np.ndarray) -> int:
        """Append an embedding for `name` and return total sample count for `name`."""

    @abstractmethod
    def is_empty(self) -> bool:
        """Return True if no embeddings exist."""


class JSONFaceStore(FaceStore):
    """Stores face embeddings in `data/faces.json`."""

    def __init__(self, path: Path | str) -> None:
        self.path = Path(path)

    def _read_raw(self) -> dict[str, dict[str, list[list[float]]]]:
        if not self.path.exists():
            return {}
        try:
            content = self.path.read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise StorageError(f"Unable to read {self.path}: {exc}") from exc
        if not content:
            return {}
        try:
            payload = json.loads(content)
        except json.JSONDecodeError as exc:
            raise StorageError(f"Corrupted JSON in {self.path}: {exc}") from exc
        faces = payload.get("faces", {}) if isinstance(payload, dict) else None
        if not isinstance(faces, dict):
            raise StorageError(f"Invalid format in {self.path}.")
        return faces

    def _write_raw(self, faces: dict[str, dict[str, list[list[float]]]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps({"version": SCHEMA_VERSION, "faces": faces}, indent=2)
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self.path.parent),
                delete=False,
                suffix=".tmp",
            ) as tmp:
                tmp.write(serialized)
                tmp.flush()
                os.fsync(tmp.fileno())
                tmp_path = tmp.name
            os.replace(tmp_path, self.path)
        except OSError as exc:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)
            raise StorageError(f"Unable to write {self.path}: {exc}") from exc

    def load_all(self) -> dict[str, list[np.ndarray]]:
        raw = self._read_raw()
        gallery: dict[str, list[np.ndarray]] = {}
        for name, record in raw.items():
            if not isinstance(record, dict):
                continue
            vectors = record.get("embeddings", [])
            if isinstance(vectors, list) and vectors:
                gallery[name] = [np.asarray(v, dtype=np.float32) for v in vectors]
        return gallery

    def add_embedding(self, name: str, embedding: np.ndarray) -> int:
        clean_name = name.strip()
        if not clean_name:
            raise StorageError("Name cannot be empty.")
        faces = self._read_raw()
        entry = faces.setdefault(clean_name, {"embeddings": []})
        entry.setdefault("embeddings", []).append(
            [float(v) for v in np.asarray(embedding, dtype=np.float32).reshape(-1)]
        )
        self._write_raw(faces)
        return len(entry["embeddings"])

    def is_empty(self) -> bool:
        return not any(self.load_all().values())
