"""Storage abstraction and JSON implementation for face embeddings."""

from __future__ import annotations

from abc import ABC, abstractmethod
import json
import os
from pathlib import Path
import tempfile

import numpy as np

from config import FACES_DB_PATH

SCHEMA_VERSION = 1


class StorageError(Exception):
    """Raised when the face embedding store cannot be read or written."""


class FaceStore(ABC):
    """Interface for persisting face embeddings.

    Implementing this ABC makes it straightforward to swap JSON storage
    for PostgreSQL (e.g., pgvector) without changing recognition or CLI code.
    """

    @abstractmethod
    def load_all(self) -> dict[str, list[np.ndarray]]:
        """Return a mapping of person name to list of embedding vectors."""

    @abstractmethod
    def add_embedding(self, name: str, embedding: np.ndarray) -> int:
        """Persist a new sample for `name` and return their total sample count."""

    @abstractmethod
    def list_names(self) -> list[str]:
        """Return sorted list of enrolled person names."""

    @abstractmethod
    def count_samples(self, name: str | None = None) -> int:
        """Return total sample count, or sample count for a specific `name`."""

    @abstractmethod
    def is_empty(self) -> bool:
        """Return True if no embeddings are stored."""


class JSONFaceStore(FaceStore):
    """Stores face embeddings in a local JSON file (`data/faces.json`)."""

    def __init__(self, path: Path | str = FACES_DB_PATH) -> None:
        self.path = Path(path)

    def _read_raw(self) -> dict[str, dict[str, list[list[float]]]]:
        if not self.path.exists():
            return {}

        try:
            content = self.path.read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise StorageError(f"Unable to read face database {self.path}: {exc}") from exc

        if not content:
            return {}

        try:
            payload = json.loads(content)
        except json.JSONDecodeError as exc:
            raise StorageError(
                f"Corrupted JSON in face database {self.path}: {exc}"
            ) from exc

        if not isinstance(payload, dict):
            raise StorageError(f"Invalid format in face database {self.path}.")

        faces = payload.get("faces", {})
        if not isinstance(faces, dict):
            raise StorageError(
                f"Invalid 'faces' entry in face database {self.path}."
            )
        return faces

    def _write_raw(self, faces: dict[str, dict[str, list[list[float]]]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "version": SCHEMA_VERSION,
            "faces": faces,
        }
        serialized = json.dumps(payload, indent=2)

        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=str(self.path.parent),
                delete=False,
                suffix=".tmp",
            ) as tmp_file:
                tmp_file.write(serialized)
                tmp_file.flush()
                os.fsync(tmp_file.fileno())
                tmp_path = tmp_file.name
            os.replace(tmp_path, self.path)
        except OSError as exc:
            if tmp_path and os.path.exists(tmp_path):
                os.unlink(tmp_path)
            raise StorageError(f"Unable to write face database {self.path}: {exc}") from exc

    def load_all(self) -> dict[str, list[np.ndarray]]:
        raw_faces = self._read_raw()
        gallery: dict[str, list[np.ndarray]] = {}
        for name, record in raw_faces.items():
            if not isinstance(record, dict):
                continue
            embeddings = record.get("embeddings", [])
            if not isinstance(embeddings, list) or not embeddings:
                continue
            gallery[name] = [
                np.asarray(vec, dtype=np.float32) for vec in embeddings
            ]
        return gallery

    def add_embedding(self, name: str, embedding: np.ndarray) -> int:
        clean_name = name.strip()
        if not clean_name:
            raise StorageError("Name cannot be empty.")

        faces = self._read_raw()
        vector = [float(v) for v in np.asarray(embedding, dtype=np.float32).reshape(-1)]

        entry = faces.setdefault(clean_name, {"embeddings": []})
        if "embeddings" not in entry or not isinstance(entry["embeddings"], list):
            entry["embeddings"] = []
        entry["embeddings"].append(vector)

        self._write_raw(faces)
        return len(entry["embeddings"])

    def list_names(self) -> list[str]:
        return sorted(self.load_all().keys())

    def count_samples(self, name: str | None = None) -> int:
        gallery = self.load_all()
        if name is not None:
            return len(gallery.get(name.strip(), []))
        return sum(len(samples) for samples in gallery.values())

    def is_empty(self) -> bool:
        return self.count_samples() == 0
