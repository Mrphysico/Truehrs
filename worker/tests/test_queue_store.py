"""Unit tests for SQLite offline event queue and exponential backoff."""

from __future__ import annotations

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from queue_store import EventQueueStore, compute_backoff_seconds


def test_backoff_grows_exponentially_and_caps() -> None:
    assert compute_backoff_seconds(1, base=2.0, cap=300.0) == 2.0
    assert compute_backoff_seconds(2, base=2.0, cap=300.0) == 4.0
    assert compute_backoff_seconds(3, base=2.0, cap=300.0) == 8.0
    assert compute_backoff_seconds(20, base=2.0, cap=300.0) == 300.0


def test_queue_persists_across_reopen_and_is_idempotent(tmp_path: Path) -> None:
    db_file = tmp_path / "events.db"
    q1 = EventQueueStore(db_file)
    q1.enqueue("evt-1", "user-1", 0.62, "2026-12-24T10:00:00Z", now=100.0)
    # Duplicate event_id is ignored
    q1.enqueue("evt-1", "user-1", 0.65, "2026-12-24T10:00:00Z", now=101.0)
    assert q1.count() == 1

    # Reopen from disk to simulate worker restart while offline
    q2 = EventQueueStore(db_file)
    due = q2.get_due(now=100.0)
    assert len(due) == 1
    assert due[0].to_payload() == {
        "eventId": "evt-1",
        "userId": "user-1",
        "score": 0.62,
        "seenAt": "2026-12-24T10:00:00Z",
    }


def test_queue_retries_with_backoff_and_clears_on_ack(tmp_path: Path) -> None:
    q = EventQueueStore(tmp_path / "events.db")
    q.enqueue("evt-2", "user-2", 0.58, "2026-12-24T10:05:00Z", now=1000.0)

    # First failure -> scheduled 2s later
    next_retry = q.mark_failed("evt-2", "timeout", now=1000.0, base_backoff=2.0)
    assert next_retry == 1002.0
    assert q.get_due(now=1001.9) == []
    assert len(q.get_due(now=1002.0)) == 1

    # Second failure -> scheduled 4s later
    next_retry_2 = q.mark_failed("evt-2", "503", now=1002.0, base_backoff=2.0)
    assert next_retry_2 == 1006.0
    assert q.get_due(now=1005.9) == []
    assert len(q.get_due(now=1006.0)) == 1

    # Acknowledge delivery -> removed
    q.mark_sent("evt-2")
    assert q.count() == 0
    assert q.get_due(now=9999.0) == []
