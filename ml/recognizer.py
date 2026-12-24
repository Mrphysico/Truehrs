"""Face detection (YuNet), embedding extraction (SFace), and cosine matching."""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
from typing import Mapping, Sequence

import cv2
import numpy as np

from config import (
    AVERAGE_FACE_WIDTH_M,
    COSINE_THRESHOLD,
    DEFAULT_HORIZONTAL_FOV_DEG,
    DETECTOR_MODEL_PATH,
    DETECTOR_MODEL_URL,
    DETECTOR_NMS_THRESHOLD,
    DETECTOR_SCORE_THRESHOLD,
    DETECTOR_TOP_K,
    RECOGNIZER_MODEL_PATH,
    RECOGNIZER_MODEL_URL,
    UNKNOWN_LABEL,
)


class FaceRecognitionError(Exception):
    """Base error for face detection and recognition operations."""


class ModelNotFoundError(FaceRecognitionError):
    """Raised when one or more required ONNX model files are missing."""


class ImageReadError(FaceRecognitionError):
    """Raised when an image file does not exist or cannot be decoded."""


class NoFaceDetectedError(FaceRecognitionError):
    """Raised when enrollment finds zero faces in an image."""


class MultipleFacesDetectedError(FaceRecognitionError):
    """Raised when enrollment finds more than one face in an image."""


@dataclass(frozen=True)
class DetectedFace:
    """Single detected face from YuNet."""

    bbox: tuple[int, int, int, int]  # (x, y, w, h)
    confidence: float
    raw: np.ndarray  # Raw 15-element YuNet row required by SFace alignCrop


@dataclass(frozen=True)
class MatchResult:
    """Result of matching a face embedding against enrolled identities."""

    name: str
    score: float
    is_match: bool


class FaceRecognizer:
    """Wrapper around OpenCV YuNet detector and SFace recognizer."""

    def __init__(
        self,
        detector_path: Path | str = DETECTOR_MODEL_PATH,
        recognizer_path: Path | str = RECOGNIZER_MODEL_PATH,
        score_threshold: float = DETECTOR_SCORE_THRESHOLD,
        nms_threshold: float = DETECTOR_NMS_THRESHOLD,
        top_k: int = DETECTOR_TOP_K,
        cosine_threshold: float = COSINE_THRESHOLD,
    ) -> None:
        self.detector_path = Path(detector_path)
        self.recognizer_path = Path(recognizer_path)
        self.cosine_threshold = float(cosine_threshold)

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
                f"  - YuNet detector: {self.detector_path}\n"
                f"    Download: {DETECTOR_MODEL_URL}"
            )
        if not self.recognizer_path.is_file():
            missing.append(
                f"  - SFace recognizer: {self.recognizer_path}\n"
                f"    Download: {RECOGNIZER_MODEL_URL}"
            )
        if missing:
            details = "\n".join(missing)
            raise ModelNotFoundError(
                f"Missing required ONNX model file(s):\n{details}\n"
                "See README.md for download instructions."
            )

    @staticmethod
    def load_image(image_path: Path | str) -> np.ndarray:
        """Load a BGR image from disk or raise ImageReadError."""
        path = Path(image_path)
        if not path.is_file():
            raise ImageReadError(f"Image file not found: {path}")

        image = cv2.imread(str(path))
        if image is None or image.size == 0:
            raise ImageReadError(
                f"Failed to read image (unsupported or corrupted file): {path}"
            )
        return image

    def detect(
        self,
        image: np.ndarray,
        min_face_size: int = 0,
    ) -> list[DetectedFace]:
        """Detect all faces in a BGR image.

        If `min_face_size > 0`, faces smaller than that (width or height) are excluded.
        """
        if image is None or image.size == 0:
            return []

        height, width = image.shape[:2]
        self._detector.setInputSize((width, height))
        _, raw_faces = self._detector.detect(image)

        if raw_faces is None:
            return []

        results: list[DetectedFace] = []
        for row in raw_faces:
            x, y, w, h = (int(round(v)) for v in row[:4])
            if min_face_size > 0 and min(w, h) < min_face_size:
                continue
            confidence = float(row[-1])
            results.append(DetectedFace(bbox=(x, y, w, h), confidence=confidence, raw=row))
        return results

    @staticmethod
    def estimate_distance_meters(
        bbox: tuple[int, int, int, int],
        frame_width: int,
        focal_length_px: float | None = None,
        face_width_m: float = AVERAGE_FACE_WIDTH_M,
        hfov_deg: float = DEFAULT_HORIZONTAL_FOV_DEG,
    ) -> float | None:
        """Estimate approximate distance to a face in meters using a pinhole model.

        Uses `focal_length_px` if provided (for calibrated cameras), otherwise
        approximates focal length from `frame_width` and `hfov_deg`.
        """
        face_w_px = bbox[2]
        if face_w_px <= 0 or frame_width <= 0:
            return None

        if focal_length_px is None or focal_length_px <= 0.0:
            half_fov_rad = math.radians(hfov_deg / 2.0)
            focal_length_px = frame_width / (2.0 * math.tan(half_fov_rad))

        return float((face_width_m * focal_length_px) / face_w_px)

    @staticmethod
    def face_sharpness(image: np.ndarray, bbox: tuple[int, int, int, int]) -> float:
        """Estimate face sharpness using the variance of the Laplacian.

        Lower values indicate motion blur or out-of-focus frames.
        """
        img_h, img_w = image.shape[:2]
        x, y, w, h = bbox
        x1 = max(0, x)
        y1 = max(0, y)
        x2 = min(img_w, x + w)
        y2 = min(img_h, y + h)
        if x2 <= x1 or y2 <= y1:
            return 0.0
        crop = image[y1:y2, x1:x2]
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        return float(cv2.Laplacian(gray, cv2.CV_64F).var())

    def extract_embedding(self, image: np.ndarray, face: DetectedFace) -> np.ndarray:
        """Align a detected face and extract its L2-normalized SFace embedding."""
        aligned = self._recognizer.alignCrop(image, face.raw)
        feature = self._recognizer.feature(aligned)
        embedding = np.asarray(feature, dtype=np.float32).reshape(-1)
        norm = float(np.linalg.norm(embedding))
        if norm > 0.0:
            embedding = embedding / norm
        return embedding

    def enroll_image(self, image: np.ndarray) -> np.ndarray:
        """Extract an embedding from an image containing exactly one face."""
        faces = self.detect(image)
        if len(faces) == 0:
            raise NoFaceDetectedError("No face detected in the image.")
        if len(faces) > 1:
            raise MultipleFacesDetectedError(
                f"Expected exactly 1 face for enrollment, found {len(faces)}."
            )
        return self.extract_embedding(image, faces[0])

    @staticmethod
    def cosine_similarity(embedding_a: np.ndarray, embedding_b: np.ndarray) -> float:
        """Compute cosine similarity between two 1D embeddings."""
        a = np.asarray(embedding_a, dtype=np.float32).reshape(-1)
        b = np.asarray(embedding_b, dtype=np.float32).reshape(-1)
        norm_a = float(np.linalg.norm(a))
        norm_b = float(np.linalg.norm(b))
        if norm_a == 0.0 or norm_b == 0.0:
            return 0.0
        return float(np.dot(a, b) / (norm_a * norm_b))

    def match(
        self,
        embedding: np.ndarray,
        gallery: Mapping[str, Sequence[np.ndarray]],
        threshold: float | None = None,
    ) -> MatchResult:
        """Match an embedding against stored embeddings per person.

        Uses the maximum cosine similarity across all samples for each name.
        Returns UNKNOWN_LABEL when the best score is below `threshold`
        (defaults to `self.cosine_threshold`).
        """
        active_threshold = self.cosine_threshold if threshold is None else float(threshold)
        best_name = UNKNOWN_LABEL
        best_score = -1.0

        for name, samples in gallery.items():
            for sample in samples:
                score = self.cosine_similarity(embedding, sample)
                if score > best_score:
                    best_score = score
                    best_name = name

        if best_score >= active_threshold and best_name != UNKNOWN_LABEL:
            return MatchResult(name=best_name, score=best_score, is_match=True)

        safe_score = 0.0 if best_score < -0.5 else best_score
        return MatchResult(name=UNKNOWN_LABEL, score=safe_score, is_match=False)
