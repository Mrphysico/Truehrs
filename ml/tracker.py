"""Temporal smoothing (consecutive-frame confirmation) and cooldown tracking."""

from __future__ import annotations

from dataclasses import dataclass
import time

from config import CONSECUTIVE_FRAMES_REQUIRED, COOLDOWN_SECONDS


@dataclass(frozen=True)
class DetectionEvent:
    """A confirmed recognition event ready to be logged or emitted."""

    name: str
    score: float
    timestamp: float


class RecognitionTracker:
    """Confirms detections across consecutive frames with per-name cooldown.

    A label must appear in `required_frames` consecutive frames before an event
    is emitted. Once emitted, the same label will not be emitted again until
    `cooldown_seconds` have elapsed.
    """

    def __init__(
        self,
        required_frames: int = CONSECUTIVE_FRAMES_REQUIRED,
        cooldown_seconds: float = COOLDOWN_SECONDS,
    ) -> None:
        if required_frames < 1:
            raise ValueError("required_frames must be at least 1.")
        if cooldown_seconds < 0:
            raise ValueError("cooldown_seconds cannot be negative.")

        self.required_frames = required_frames
        self.cooldown_seconds = cooldown_seconds
        self._streaks: dict[str, int] = {}
        self._last_emitted: dict[str, float] = {}

    def reset(self) -> None:
        """Clear all active streaks and cooldown history."""
        self._streaks.clear()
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

        # Reset streaks for any label not observed in this frame
        for existing_name in list(self._streaks.keys()):
            if existing_name not in best_per_name:
                del self._streaks[existing_name]

        events: list[DetectionEvent] = []
        for name, score in best_per_name.items():
            streak = self._streaks.get(name, 0) + 1
            self._streaks[name] = streak

            if streak < self.required_frames:
                continue

            last_time = self._last_emitted.get(name)
            if last_time is None or (current_time - last_time) >= self.cooldown_seconds:
                self._last_emitted[name] = current_time
                events.append(DetectionEvent(name=name, score=score, timestamp=current_time))

        return events
