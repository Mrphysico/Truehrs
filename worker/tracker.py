"""Multi-face tracking, frame confirmation, and duplicate prevention (Phase 2)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import math
import uuid


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def format_utc_iso(dt: datetime) -> str:
    """Format a datetime as UTC ISO-8601 string with trailing 'Z'."""
    utc_dt = dt.astimezone(timezone.utc) if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    return utc_dt.isoformat().replace("+00:00", "Z")


def compute_iou(
    box_a: tuple[int, int, int, int],
    box_b: tuple[int, int, int, int],
) -> float:
    """Compute Intersection-over-Union for two (x, y, w, h) bounding boxes."""
    ax1, ay1, aw, ah = box_a
    bx1, by1, bw, bh = box_b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh

    inter_x1 = max(ax1, bx1)
    inter_y1 = max(ay1, by1)
    inter_x2 = min(ax2, bx2)
    inter_y2 = min(ay2, by2)
    if inter_x2 <= inter_x1 or inter_y2 <= inter_y1:
        return 0.0

    inter_area = (inter_x2 - inter_x1) * (inter_y2 - inter_y1)
    union_area = aw * ah + bw * bh - inter_area
    if union_area <= 0:
        return 0.0
    return float(inter_area / union_area)


def _centroid_distance(
    box_a: tuple[int, int, int, int],
    box_b: tuple[int, int, int, int],
) -> float:
    ax, ay, aw, ah = box_a
    bx, by, bw, bh = box_b
    acx, acy = ax + aw / 2.0, ay + ah / 2.0
    bcx, bcy = bx + bw / 2.0, by + bh / 2.0
    return math.hypot(acx - bcx, acy - bcy)


@dataclass(frozen=True)
class AttendanceEventPayload:
    """Event emitted once per confirmed face track."""

    event_id: str
    user_id: str
    score: float
    seen_at: str

    def to_dict(self) -> dict[str, object]:
        return {
            "eventId": self.event_id,
            "userId": self.user_id,
            "score": round(self.score, 4),
            "seenAt": self.seen_at,
        }


@dataclass
class FaceTrack:
    """State for a single person walking across the camera frame."""

    track_id: int
    bbox: tuple[int, int, int, int]
    missed_frames: int = 0
    votes: list[tuple[str, float, str]] = field(default_factory=list)
    confirmed_user: str | None = None
    confirmed_score: float = 0.0
    emitted: bool = False


class FaceTracker:
    """Tracks faces across frames using IoU with centroid-distance fallback.

    Accepts an identity only after `confirm_frames` agreeing good matches on
    the same track, and emits strictly one event per track (plus an optional
    per-user cooldown to guard against track-ID splits).
    """

    def __init__(
        self,
        confirm_frames: int = 3,
        iou_threshold: float = 0.25,
        max_centroid_distance_ratio: float = 1.2,
        max_missed_frames: int = 12,
        duplicate_cooldown_seconds: float = 10.0,
    ) -> None:
        if confirm_frames < 1:
            raise ValueError("confirm_frames must be at least 1.")
        if max_missed_frames < 0:
            raise ValueError("max_missed_frames cannot be negative.")
        if duplicate_cooldown_seconds < 0:
            raise ValueError("duplicate_cooldown_seconds cannot be negative.")

        self.confirm_frames = confirm_frames
        self.iou_threshold = iou_threshold
        self.max_centroid_distance_ratio = max_centroid_distance_ratio
        self.max_missed_frames = max_missed_frames
        self.duplicate_cooldown_seconds = duplicate_cooldown_seconds

        self._next_track_id = 1
        self._tracks: dict[int, FaceTrack] = {}
        self._last_emitted_at: dict[str, datetime] = {}

    @property
    def active_tracks(self) -> list[FaceTrack]:
        return list(self._tracks.values())

    def update(
        self,
        bboxes: list[tuple[int, int, int, int]],
    ) -> list[tuple[int, FaceTrack]]:
        """Associate detected bounding boxes with existing tracks.

        Returns a list of `(detection_index, track)` pairs for the current frame.
        Unmatched active tracks increment `missed_frames` and expire after
        `max_missed_frames`.
        """
        existing = list(self._tracks.values())
        candidate_pairs: list[tuple[float, int, int]] = []

        for det_idx, det_box in enumerate(bboxes):
            for track in existing:
                iou = compute_iou(det_box, track.bbox)
                if iou >= self.iou_threshold:
                    # Prefer higher IoU (score in [1.0, 2.0])
                    candidate_pairs.append((1.0 + iou, det_idx, track.track_id))
                    continue

                max_dim = max(det_box[2], det_box[3], track.bbox[2], track.bbox[3], 1)
                dist_ratio = _centroid_distance(det_box, track.bbox) / max_dim
                if dist_ratio <= self.max_centroid_distance_ratio:
                    # Fallback score in [0.0, 1.0) so IoU matches always win
                    candidate_pairs.append((1.0 - (dist_ratio / (self.max_centroid_distance_ratio + 1e-6)), det_idx, track.track_id))

        candidate_pairs.sort(key=lambda item: item[0], reverse=True)

        matched_dets: dict[int, int] = {}
        used_tracks: set[int] = set()
        for _, det_idx, track_id in candidate_pairs:
            if det_idx in matched_dets or track_id in used_tracks:
                continue
            matched_dets[det_idx] = track_id
            used_tracks.add(track_id)

        assignments: list[tuple[int, FaceTrack]] = []
        for det_idx, det_box in enumerate(bboxes):
            track_id = matched_dets.get(det_idx)
            if track_id is not None:
                track = self._tracks[track_id]
                track.bbox = det_box
                track.missed_frames = 0
            else:
                track_id = self._next_track_id
                self._next_track_id += 1
                track = FaceTrack(track_id=track_id, bbox=det_box)
                self._tracks[track_id] = track
            assignments.append((det_idx, track))

        # Age unmatched tracks and remove expired ones
        for track_id in list(self._tracks.keys()):
            if track_id not in used_tracks and track_id not in matched_dets.values():
                track = self._tracks[track_id]
                track.missed_frames += 1
                if track.missed_frames > self.max_missed_frames:
                    del self._tracks[track_id]

        return assignments

    def record_match(
        self,
        track: FaceTrack,
        user_id: str,
        score: float,
        is_match: bool,
        seen_at: datetime | None = None,
    ) -> AttendanceEventPayload | None:
        """Record a good-frame recognition result on a track.

        If `is_match` is False (unknown or ambiguous runner-up margin), the
        disagreeing frame clears pending votes so we never guess.
        Returns an `AttendanceEventPayload` exactly once when `confirm_frames`
        agreeing matches accumulate and the user is not inside cooldown.
        """
        if track.emitted:
            return None

        if not is_match:
            track.votes.clear()
            return None

        now_utc = _utc_now() if seen_at is None else (
            seen_at.astimezone(timezone.utc)
            if seen_at.tzinfo is not None
            else seen_at.replace(tzinfo=timezone.utc)
        )
        now_iso = format_utc_iso(now_utc)

        if track.votes and track.votes[-1][0] != user_id:
            track.votes.clear()

        track.votes.append((user_id, float(score), now_iso))

        if len(track.votes) < self.confirm_frames:
            return None

        avg_score = sum(v[1] for v in track.votes) / len(track.votes)
        track.confirmed_user = user_id
        track.confirmed_score = avg_score
        track.emitted = True

        last_time = self._last_emitted_at.get(user_id)
        if (
            last_time is not None
            and self.duplicate_cooldown_seconds > 0.0
            and (now_utc - last_time).total_seconds() < self.duplicate_cooldown_seconds
        ):
            return None

        self._last_emitted_at[user_id] = now_utc
        return AttendanceEventPayload(
            event_id=str(uuid.uuid4()),
            user_id=user_id,
            score=avg_score,
            seen_at=now_iso,
        )
