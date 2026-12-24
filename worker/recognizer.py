"""YuNet detection, quality gating, SFace embeddings, and cosine matching."""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
from typing import Mapping, Sequence

import cv2
import numpy as np

from config import (
    DETECTOR_MODEL_URL,
    RECOGNIZER_MODEL_URL,
    UNKNOWN_LABEL,
)


class FaceRecognitionError(Exception):
    """Base error for face detection and recognition operations."""


class ModelNotFoundError(FaceRecognitionError):
    """Raised when required ONNX model files are missing."""


class ImageReadError(FaceRecognitionError):
    """Raised when an image file does not exist or cannot be decoded."""


class NoFaceDetectedError(FaceRecognitionError):
    """Raised when enrollment/embedding finds zero faces."""


class MultipleFacesDetectedError(FaceRecognitionError):
    """Raised when enrollment/embedding finds more than one face."""


@dataclass(frozen=True)
class DetectedFace:
    """Single detected face from YuNet."""

    bbox: tuple[int, int, int, int]  # (x, y, w, h)
    confidence: float
    raw: np.ndarray  # 15-value YuNet row: bbox(4) + 5 landmarks(10) + score(1)


@dataclass(frozen=True)
class QualityReport:
    """Quality check result for a detected face."""

    ok: bool
    reason: str | None  # None, "too_small", "blurry", "turned"
    sharpness: float
    yaw_ratio: float


@dataclass(frozen=True)
class MatchResult:
    """Matching result against enrolled identities, including runner-up score."""

    name: str
    score: float
    second_best_score: float
    margin: float
    is_match: bool


class FaceRecognizer:
    """Wrapper around OpenCV YuNet detector and SFace recognizer."""

    MODEL_NAME = "sface_2021dec"

    def __init__(
        self,
        detector_path: Path | str,
        recognizer_path: Path | str,
        score_threshold: float = 0.7,
        nms_threshold: float = 0.3,
        top_k: int = 5000,
        cosine_threshold: float = 0.363,
        min_score_margin: float = 0.08,
    ) -> None:
        self.detector_path = Path(detector_path)
        self.recognizer_path = Path(recognizer_path)
        self.cosine_threshold = float(cosine_threshold)
        self.min_score_margin = float(min_score_margin)

        self._validate_models()

        self._detector = cv2.FaceDetectorYN.create(
            model=str(self.detector_path),
            config="",
            input_size=(320, 320),
            score_threshold=score_threshold,
            nms_threshold=nms_threshold,
            top_k=top_k,
        )
        self._recognizer = cv2.FaceRecognizerSF.create(
            model=str(self.recognizer_path),
            config="",
        )

    def _validate_models(self) -> None:
        missing: list[str] = []
        if not self.detector_path.is_file():
            missing.append(
                f"  - YuNet detector: {self.detector_path}\n    Download: {DETECTOR_MODEL_URL}"
            )
        if not self.recognizer_path.is_file():
            missing.append(
                f"  - SFace recognizer: {self.recognizer_path}\n    Download: {RECOGNIZER_MODEL_URL}"
            )
        if missing:
            raise ModelNotFoundError(
                "Missing required ONNX model file(s):\n" + "\n".join(missing)
            )

    @staticmethod
    def load_image(image_path: Path | str) -> np.ndarray:
        """Load a BGR image from disk or raise ImageReadError."""
        path = Path(image_path)
        if not path.is_file():
            raise ImageReadError(f"Image file not found: {path}")
        image = cv2.imread(str(path))
        if image is None or image.size == 0:
            raise ImageReadError(f"Failed to decode image file: {path}")
        return image

    def detect(self, image: np.ndarray) -> list[DetectedFace]:
        """Detect all faces in a BGR frame."""
        if image is None or image.size == 0:
            return []
        height, width = image.shape[:2]
        self._detector.setInputSize((width, height))
        _, raw_faces = self._detector.detect(image)
        if raw_faces is None:
            return []

        faces: list[DetectedFace] = []
        for row in raw_faces:
            x, y, w, h = (int(round(v)) for v in row[:4])
            faces.append(DetectedFace(bbox=(x, y, w, h), confidence=float(row[-1]), raw=row))
        return faces

    @staticmethod
    def face_sharpness(image: np.ndarray, bbox: tuple[int, int, int, int]) -> float:
        """Estimate sharpness using variance of the Laplacian on the face crop."""
        img_h, img_w = image.shape[:2]
        x, y, w, h = bbox
        x1, y1 = max(0, x), max(0, y)
        x2, y2 = min(img_w, x + w), min(img_h, y + h)
        if x2 <= x1 or y2 <= y1:
            return 0.0
        gray = cv2.cvtColor(image[y1:y2, x1:x2], cv2.COLOR_BGR2GRAY)
        return float(cv2.Laplacian(gray, cv2.CV_64F).var())

    @staticmethod
    def estimate_yaw_ratio(raw_landmarks: np.ndarray) -> float:
        """Estimate horizontal head turn using YuNet eye and nose landmarks.

        Returns ~0.0 when facing straight ahead; larger values mean turned further.
        """
        re_x = float(raw_landmarks[4])
        le_x = float(raw_landmarks[6])
        nose_x = float(raw_landmarks[8])
        eye_dist = abs(le_x - re_x)
        if eye_dist < 1.0:
            return 1.0
        eye_mid_x = (re_x + le_x) / 2.0
        return abs(nose_x - eye_mid_x) / eye_dist

    @classmethod
    def check_quality(
        cls,
        image: np.ndarray,
        face: DetectedFace,
        min_face_size: int = 40,
        min_sharpness: float = 25.0,
        max_yaw_ratio: float = 0.45,
    ) -> QualityReport:
        """Reject faces that are too small, blurry, or turned too far."""
        _, _, w, h = face.bbox
        sharpness = cls.face_sharpness(image, face.bbox)
        yaw_ratio = cls.estimate_yaw_ratio(face.raw)

        if min_face_size > 0 and min(w, h) < min_face_size:
            return QualityReport(False, "too_small", sharpness, yaw_ratio)
        if min_sharpness > 0.0 and sharpness < min_sharpness:
            return QualityReport(False, "blurry", sharpness, yaw_ratio)
        if max_yaw_ratio > 0.0 and yaw_ratio > max_yaw_ratio:
            return QualityReport(False, "turned", sharpness, yaw_ratio)
        return QualityReport(True, None, sharpness, yaw_ratio)

    def extract_embedding(self, image: np.ndarray, face: DetectedFace) -> np.ndarray:
        """Align a face and return its L2-normalized SFace embedding (float32)."""
        aligned = self._recognizer.alignCrop(image, face.raw)
        feature = self._recognizer.feature(aligned)
        embedding = np.asarray(feature, dtype=np.float32).reshape(-1)
        norm = float(np.linalg.norm(embedding))
        if norm > 0.0:
            embedding = embedding / norm
        return embedding

    def embed_single_face(self, image: np.ndarray) -> np.ndarray:
        """Require exactly one face and return its normalized embedding."""
        faces = self.detect(image)
        if len(faces) == 0:
            raise NoFaceDetectedError("No face detected in the image.")
        if len(faces) > 1:
            raise MultipleFacesDetectedError(
                f"Expected exactly 1 face, found {len(faces)}."
            )
        return self.extract_embedding(image, faces[0])

    @staticmethod
    def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
        """Compute cosine similarity between two 1D vectors."""
        va = np.asarray(a, dtype=np.float32).reshape(-1)
        vb = np.asarray(b, dtype=np.float32).reshape(-1)
        na = float(np.linalg.norm(va))
        nb = float(np.linalg.norm(vb))
        if na == 0.0 or nb == 0.0:
            return 0.0
        return float(np.dot(va, vb) / (na * nb))

    def match(
        self,
        embedding: np.ndarray,
        gallery: Mapping[str, Sequence[np.ndarray]],
        threshold: float | None = None,
        min_margin: float | None = None,
    ) -> MatchResult:
        """Match an embedding against stored embeddings per person.

        Takes the maximum similarity per identity, and accepts the best match
        only when `best_score >= threshold` AND `best_score - second_best >= min_margin`.
        Never guesses between two close candidates.
        """
        active_threshold = self.cosine_threshold if threshold is None else float(threshold)
        active_margin = self.min_score_margin if min_margin is None else float(min_margin)

        scores_by_person: list[tuple[str, float]] = []
        for name, samples in gallery.items():
            if not samples:
                continue
            best_for_person = max(self.cosine_similarity(embedding, s) for s in samples)
            scores_by_person.append((name, best_for_person))

        if not scores_by_person:
            return MatchResult(UNKNOWN_LABEL, 0.0, 0.0, 0.0, False)

        scores_by_person.sort(key=lambda item: item[1], reverse=True)
        best_name, best_score = scores_by_person[0]
        second_best = scores_by_person[1][1] if len(scores_by_person) > 1 else 0.0
        margin = best_score - max(second_best, 0.0) if len(scores_by_person) > 1 else best_score

        clearly_ahead = len(scores_by_person) == 1 or margin >= active_margin
        is_match = best_score >= active_threshold and clearly_ahead

        return MatchResult(
            name=best_name if is_match else UNKNOWN_LABEL,
            score=max(best_score, 0.0),
            second_best_score=max(second_best, 0.0),
            margin=max(margin, 0.0),
            is_match=is_match,
        )

    @staticmethod
    def estimate_distance_meters(
        bbox: tuple[int, int, int, int],
        frame_width: int,
        face_width_m: float = 0.145,
        hfov_deg: float = 65.0,
    ) -> float | None:
        """Approximate distance in meters via pinhole camera model."""
        face_w_px = bbox[2]
        if face_w_px <= 0 or frame_width <= 0:
            return None
        focal_px = frame_width / (2.0 * math.tan(math.radians(hfov_deg / 2.0)))
        return float((face_width_m * focal_px) / face_w_px)
