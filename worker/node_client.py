"""HTTP client for communicating with the Truehrs Node API (Phase 4).

Never sends images or video — only numeric embeddings and attendance events.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx
import numpy as np


@dataclass(frozen=True)
class SyncedGallery:
    """Cached embeddings and display names fetched from Node."""

    embeddings: dict[str, list[np.ndarray]]  # userId -> list of normalized vectors
    names: dict[str, str]                    # userId -> display name
    synced_at: str


class NodeApiError(Exception):
    """Raised on HTTP or network errors talking to the Node API."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class NodeApiClient:
    """Thin wrapper over httpx for device sync, event delivery, and enrollment."""

    def __init__(
        self,
        base_url: str,
        device_api_key: str = "",
        timeout: float = 10.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.device_api_key = device_api_key
        self._client = httpx.Client(base_url=self.base_url, timeout=timeout)

    def close(self) -> None:
        self._client.close()

    def _device_headers(self) -> dict[str, str]:
        return {"X-Device-Key": self.device_api_key}

    def fetch_embeddings(self) -> SyncedGallery:
        """GET /api/device/embeddings (returns active, consented users only)."""
        try:
            resp = self._client.get("/api/device/embeddings", headers=self._device_headers())
        except httpx.HTTPError as exc:
            raise NodeApiError(f"Network error fetching embeddings: {exc}") from exc

        if resp.status_code >= 400:
            raise NodeApiError(
                f"Failed to fetch embeddings ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
            )

        payload = resp.json()
        embeddings: dict[str, list[np.ndarray]] = {}
        names: dict[str, str] = {}

        for user in payload.get("users", []):
            user_id = str(user["userId"])
            vectors = [
                np.asarray(vec, dtype=np.float32)
                for vec in user.get("embeddings", [])
                if vec
            ]
            if not vectors:
                continue
            embeddings[user_id] = vectors
            names[user_id] = str(user.get("name", user_id))

        return SyncedGallery(
            embeddings=embeddings,
            names=names,
            synced_at=str(payload.get("syncedAt", "")),
        )

    def send_event(self, payload: dict[str, Any]) -> dict[str, Any]:
        """POST /api/attendance/events (idempotent by eventId)."""
        try:
            resp = self._client.post(
                "/api/attendance/events",
                json=payload,
                headers=self._device_headers(),
            )
        except httpx.HTTPError as exc:
            raise NodeApiError(f"Network error sending event: {exc}") from exc

        if resp.status_code >= 400:
            raise NodeApiError(
                f"Failed to send event ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
            )
        return resp.json()

    def login_admin(self, email: str, password: str) -> str:
        """POST /api/auth/login and return the JWT access token."""
        try:
            resp = self._client.post(
                "/api/auth/login",
                json={"email": email, "password": password},
            )
        except httpx.HTTPError as exc:
            raise NodeApiError(f"Network error logging in: {exc}") from exc

        if resp.status_code >= 400:
            raise NodeApiError(
                f"Admin login failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
            )
        data = resp.json()
        return str(data["accessToken"])

    def enroll_embedding(
        self,
        access_token: str,
        user_id: str,
        embedding: np.ndarray,
        model: str,
    ) -> dict[str, Any]:
        """POST /api/users/:id/faces with a numeric embedding (never an image)."""
        vector = [float(v) for v in np.asarray(embedding, dtype=np.float32).reshape(-1)]
        try:
            resp = self._client.post(
                f"/api/users/{user_id}/faces",
                json={"vector": vector, "model": model},
                headers={"Authorization": f"Bearer {access_token}"},
            )
        except httpx.HTTPError as exc:
            raise NodeApiError(f"Network error uploading embedding: {exc}") from exc

        if resp.status_code >= 400:
            raise NodeApiError(
                f"Enrollment failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
            )
        return resp.json()
