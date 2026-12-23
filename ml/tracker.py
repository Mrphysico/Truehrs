"""Temporal smoothing (consecutive-frame confirmation) and cooldown tracking."""

from __future__ import annotations

from dataclasses import dataclass
import time

from config import (
    CONSECUTIVE_FRAMES_REQUIRED,
    COOLDOWN_SECONDS,
    MAX_MISSED_FRAMES,
    UNKNOWN_LABEL,
)


@dataclass(frozen=True)
class DetectionEvent:
    """A confirmed recognition event ready to be logged or emitted."""

    name: str
    score: float
    timestamp: float


class RecognitionTracker:
    """Confirms detections across consecutive frames with per-name cooldown.

    A label must appear in `required_frames` consecutive frames before an event
    is emitted (or `unknown_required_frames` for UNKNOWN_LABEL, which helps
    prevent brief walking blur from triggering false Unknown alerts).
    `max_missed_frames` allows short 1-2 frame dropouts without resetting a
    person's streak. Once emitted, the same label will not be emitted again
    until `cooldown_seconds` have elapsed.
    """

    def __init__(
        self,
        required_frames: int = CONSECUTIVE_FRAMES_REQUIRED,
        cooldown_seconds: float = COOLDOWN_SECONDS,
        unknown_required_frames: int | None = None,
        max_missed_frames: int = MAX_MISSED_FRAMES,
    ) -> None:
        if required_frames < 1:
            raise ValueError("required_frames must be at least 1.")
        if cooldown_seconds < 0:
            raise ValueError("cooldown_seconds cannot be negative.")
        if unknown_required_frames is not None and unknown_required_frames < 1:
            raise ValueError("unknown_required_frames must be at least 1.")
        if max_missed_frames < 0:
            raise ValueError("max_missed_frames cannot be negative.")

        self.required_frames = required_frames
        self.unknown_required_frames = (
            required_frames if unknown_required_frames is None else unknown_required_frames
        )
        self.cooldown_seconds = cooldown_seconds
        self.max_missed_frames = max_missed_frames
        self._streaks: dict[str, int] = {}
        self._missed: dict[str, int] = {}
        self._last_emitted: dict[str, float] = {}

    def reset(self) -> None:
        """Clear all active streaks and cooldown history."""
        self._streaks.clear()
        self._missed.clear()
        self._last_emitted.clear()

    def update_frame(
        self,
        detections: list[tuple[str, float]],
        now: float | None = None,
    ) -> list[DetectionEvent]:
        """Process all (name, score) detections from a single frame.

        If a label appears multiple times in one frame (e.g., multiple unknown
        faces), the highest score is kept for that label in the frame.
        """
        current_time = time.monotonic() if now is None else now

        best_per_name: dict[str, float] = {}
        for name, score in detections:
            if name not in best_per_name or score > best_per_name[name]:
                best_per_name[name] = score

        # Tolerate brief dropouts (e.g. motion blur while walking) before resetting
        for existing_name in list(self._streaks.keys()):
            if existing_name not in best_per_name:
                missed = self._missed.get(existing_name, 0) + 1
                if missed > self.max_missed_frames:
                    del self._streaks[existing_name]
                    self._missed.pop(existing_name, None)
                else:
                    self._missed[existing_name] = missed

        events: list[DetectionEvent] = []
        for name, score in best_per_name.items():
            streak = self._streaks.get(name, 0) + 1
            self._streaks[name] = streak
            self._missed[name] = 0

            needed = (
                self.unknown_required_frames
                if name == UNKNOWN_LABEL
                else self.required_frames
            )
            if streak < needed:
                continue

            last_time = self._last_emitted.get(name)
            if last_time is None or (current_time - last_time) >= self.cooldown_seconds:
                self._last_emitted[name] = current_time
                events.append(DetectionEvent(name=name, score=score, timestamp=current_time))

        return events
