"""SQLite offline retry queue for attendance events (Phase 4)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import sqlite3
import time


@dataclass(frozen=True)
class QueuedEvent:
    """An unsent attendance event persisted in SQLite."""

    event_id: str
    user_id: str
    score: float
    seen_at: str
    attempts: int
    next_retry_at: float
    last_error: str | None

    def to_payload(self) -> dict[str, object]:
        return {
            "eventId": self.event_id,
            "userId": self.user_id,
            "score": self.score,
            "seenAt": self.seen_at,
        }


def compute_backoff_seconds(attempts: int, base: float = 2.0, cap: float = 300.0) -> float:
    """Exponential backoff delay in seconds, capped at `cap`."""
    return min(base * (2 ** max(attempts - 1, 0)), cap)


class EventQueueStore:
    """Durable SQLite queue that survives worker restarts and network outages."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS pending_events (
                    event_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    score REAL NOT NULL,
                    seen_at TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_retry_at REAL NOT NULL DEFAULT 0,
                    last_error TEXT,
                    created_at REAL NOT NULL
                )
                """
            )
            conn.commit()

    def enqueue(
        self,
        event_id: str,
        user_id: str,
        score: float,
        seen_at: str,
        now: float | None = None,
    ) -> None:
        """Persist an event for delivery (idempotent on `event_id`)."""
        ts = time.time() if now is None else now
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR IGNORE INTO pending_events
                    (event_id, user_id, score, seen_at, attempts, next_retry_at, created_at)
                VALUES (?, ?, ?, ?, 0, ?, ?)
                """,
                (event_id, user_id, float(score), seen_at, ts, ts),
            )
            conn.commit()

    def get_due(self, limit: int = 50, now: float | None = None) -> list[QueuedEvent]:
        """Return events whose `next_retry_at` has elapsed."""
        ts = time.time() if now is None else now
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT event_id, user_id, score, seen_at, attempts, next_retry_at, last_error
                FROM pending_events
                WHERE next_retry_at <= ?
                ORDER BY created_at ASC
                LIMIT ?
                """,
                (ts, limit),
            ).fetchall()

        return [
            QueuedEvent(
                event_id=row["event_id"],
                user_id=row["user_id"],
                score=float(row["score"]),
                seen_at=row["seen_at"],
                attempts=int(row["attempts"]),
                next_retry_at=float(row["next_retry_at"]),
                last_error=row["last_error"],
            )
            for row in rows
        ]

    def mark_sent(self, event_id: str) -> None:
        """Remove a delivered (or permanently rejected) event from the queue."""
        with self._connect() as conn:
            conn.execute("DELETE FROM pending_events WHERE event_id = ?", (event_id,))
            conn.commit()

    def mark_failed(
        self,
        event_id: str,
        error: str,
        now: float | None = None,
        base_backoff: float = 2.0,
        max_backoff: float = 300.0,
    ) -> float:
        """Increment retry count and schedule next retry with exponential backoff."""
        ts = time.time() if now is None else now
        with self._connect() as conn:
            row = conn.execute(
                "SELECT attempts FROM pending_events WHERE event_id = ?",
                (event_id,),
            ).fetchone()
            if row is None:
                return ts
            next_attempts = int(row["attempts"]) + 1
            delay = compute_backoff_seconds(next_attempts, base=base_backoff, cap=max_backoff)
            next_retry = ts + delay
            conn.execute(
                """
                UPDATE pending_events
                SET attempts = ?, next_retry_at = ?, last_error = ?
                WHERE event_id = ?
                """,
                (next_attempts, next_retry, error[:500], event_id),
            )
            conn.commit()
        return next_retry

    def count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM pending_events").fetchone()
            return int(row["cnt"]) if row else 0
