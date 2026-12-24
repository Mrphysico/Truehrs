"""Unit tests for multi-face tracking, confirmation, and duplicate prevention."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tracker import FaceTracker, compute_iou


def test_compute_iou_overlap_and_disjoint() -> None:
    assert compute_iou((0, 0, 100, 100), (0, 0, 100, 100)) == 1.0
    assert compute_iou((0, 0, 100, 100), (200, 200, 100, 100)) == 0.0
    mid = compute_iou((0, 0, 100, 100), (50, 0, 100, 100))
    assert abs(mid - (50 * 100) / (150 * 100)) < 1e-6


def test_track_persists_with_iou_and_centroid_fallback() -> None:
    tracker = FaceTracker(confirm_frames=3, iou_threshold=0.25, max_missed_frames=5)

    [(idx, t1)] = tracker.update([(100, 100, 80, 80)])
    assert idx == 0

    # Overlapping frame keeps same track_id
    [(_, t2)] = tracker.update([(115, 105, 80, 80)])
    assert t2.track_id == t1.track_id

    # Fast-walking jump with zero IoU still matches via centroid fallback
    [(_, t3)] = tracker.update([(200, 110, 80, 80)])
    assert t3.track_id == t1.track_id


def test_multiple_people_tracked_independently() -> None:
    tracker = FaceTracker(confirm_frames=3)
    assignments_1 = tracker.update([(50, 100, 80, 80), (400, 100, 80, 80)])
    ids_1 = {track.track_id for _, track in assignments_1}
    assert len(ids_1) == 2

    assignments_2 = tracker.update([(60, 100, 80, 80), (410, 100, 80, 80)])
    ids_2 = {track.track_id for _, track in assignments_2}
    assert ids_1 == ids_2


def test_requires_three_agreeing_good_frames_and_emits_once() -> None:
    tracker = FaceTracker(confirm_frames=3, duplicate_cooldown_seconds=10.0)
    t0 = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)

    [(_, track)] = tracker.update([(100, 100, 80, 80)])
    assert tracker.record_match(track, "user-1", 0.60, True, seen_at=t0) is None
    assert tracker.record_match(track, "user-1", 0.62, True, seen_at=t0 + timedelta(milliseconds=100)) is None

    event = tracker.record_match(track, "user-1", 0.64, True, seen_at=t0 + timedelta(milliseconds=200))
    assert event is not None
    payload = event.to_dict()
    assert payload["userId"] == "user-1"
    assert abs(payload["score"] - 0.62) < 1e-3
    assert payload["seenAt"].endswith("Z")
    assert len(payload["eventId"]) > 10

    # Same track never emits a second event
    assert tracker.record_match(track, "user-1", 0.70, True, seen_at=t0 + timedelta(seconds=30)) is None


def test_disagreeing_or_unknown_frame_resets_votes() -> None:
    tracker = FaceTracker(confirm_frames=3)
    t0 = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)
    [(_, track)] = tracker.update([(100, 100, 80, 80)])

    assert tracker.record_match(track, "user-1", 0.55, True, seen_at=t0) is None
    assert tracker.record_match(track, "user-1", 0.56, True, seen_at=t0) is None
    # Ambiguous/unknown frame resets pending confirmation votes
    assert tracker.record_match(track, "Unknown", 0.30, False, seen_at=t0) is None
    assert len(track.votes) == 0

    # Switching candidate also resets pending votes
    assert tracker.record_match(track, "user-1", 0.55, True, seen_at=t0) is None
    assert tracker.record_match(track, "user-2", 0.58, True, seen_at=t0) is None
    assert len(track.votes) == 1
    assert tracker.record_match(track, "user-2", 0.59, True, seen_at=t0) is None
    ev = tracker.record_match(track, "user-2", 0.60, True, seen_at=t0)
    assert ev is not None and ev.user_id == "user-2"


def test_duplicate_cooldown_prevents_reemit_after_track_expires() -> None:
    tracker = FaceTracker(confirm_frames=3, max_missed_frames=1, duplicate_cooldown_seconds=10.0)
    t0 = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)

    [(_, track1)] = tracker.update([(100, 100, 80, 80)])
    for i in range(3):
        ev = tracker.record_match(track1, "user-1", 0.6, True, seen_at=t0 + timedelta(milliseconds=50 * i))
    assert ev is not None

    # Track expires after > max_missed_frames empty updates
    tracker.update([])
    tracker.update([])
    assert tracker.active_tracks == []

    # Same person re-enters within 10s -> new track, duplicate suppressed
    [(_, track2)] = tracker.update([(100, 100, 80, 80)])
    assert track2.track_id != track1.track_id
    for i in range(3):
        ev2 = tracker.record_match(track2, "user-1", 0.6, True, seen_at=t0 + timedelta(seconds=5, milliseconds=50 * i))
    assert ev2 is None
    assert track2.emitted is True

    # After cooldown expires, re-entry emits again
    tracker.update([])
    tracker.update([])
    [(_, track3)] = tracker.update([(100, 100, 80, 80)])
    for i in range(3):
        ev3 = tracker.record_match(track3, "user-1", 0.6, True, seen_at=t0 + timedelta(seconds=12, milliseconds=50 * i))
    assert ev3 is not None and ev3.event_id != ev.event_id
