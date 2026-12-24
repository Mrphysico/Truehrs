"""Environment-backed configuration for the Truehrs Python worker."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _env_bool(key: str, default: bool) -> bool:
    raw = os.getenv(key)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class WorkerConfig(BaseModel):
    """Configuration for camera capture, recognition, storage, and local API."""

    base_dir: Path = BASE_DIR
    models_dir: Path = BASE_DIR / "models"
    data_dir: Path = BASE_DIR / "data"

    detector_model: Path = Field(
        default_factory=lambda: Path(
            os.getenv(
                "DETECTOR_MODEL_PATH",
                str(BASE_DIR / "models" / "face_detection_yunet_2023mar.onnx"),
            )
        )
    )
    recognizer_model: Path = Field(
        default_factory=lambda: Path(
            os.getenv(
                "RECOGNIZER_MODEL_PATH",
                str(BASE_DIR / "models" / "face_recognition_sface_2021dec.onnx"),
            )
        )
    )
    faces_db_path: Path = Field(
        default_factory=lambda: Path(
            os.getenv("FACES_DB_PATH", str(BASE_DIR / "data" / "faces.json"))
        )
    )

    # Camera source: integer index (e.g. "0") or RTSP URL (e.g. "rtsp://...")
    camera_source: str = Field(default_factory=lambda: os.getenv("CAMERA_SOURCE", "0"))
    camera_width: int = Field(default_factory=lambda: int(os.getenv("CAMERA_WIDTH", "1280")))
    camera_height: int = Field(default_factory=lambda: int(os.getenv("CAMERA_HEIGHT", "720")))
    camera_reconnect_seconds: float = Field(
        default_factory=lambda: float(os.getenv("CAMERA_RECONNECT_SECONDS", "2.0"))
    )

    # YuNet detection & SFace recognition parameters
    detector_score_threshold: float = Field(
        default_factory=lambda: float(os.getenv("DETECTOR_SCORE_THRESHOLD", "0.7"))
    )
    detector_nms_threshold: float = Field(
        default_factory=lambda: float(os.getenv("DETECTOR_NMS_THRESHOLD", "0.3"))
    )
    detector_top_k: int = Field(default_factory=lambda: int(os.getenv("DETECTOR_TOP_K", "5000")))
    cosine_threshold: float = Field(
        default_factory=lambda: float(os.getenv("COSINE_THRESHOLD", "0.363"))
    )
    min_score_margin: float = Field(
        default_factory=lambda: float(os.getenv("MIN_SCORE_MARGIN", "0.08"))
    )

    # Face quality gates
    min_face_size: int = Field(default_factory=lambda: int(os.getenv("MIN_FACE_SIZE", "40")))
    min_sharpness: float = Field(default_factory=lambda: float(os.getenv("MIN_SHARPNESS", "25.0")))
    max_yaw_ratio: float = Field(default_factory=lambda: float(os.getenv("MAX_YAW_RATIO", "0.45")))

    # Approximate distance estimate (pinhole model)
    average_face_width_m: float = 0.145
    default_hfov_deg: float = 65.0

    # Tracking, confirmation, and duplicate prevention (Phase 2)
    confirm_frames: int = Field(default_factory=lambda: int(os.getenv("CONFIRM_FRAMES", "3")))
    track_iou_threshold: float = Field(
        default_factory=lambda: float(os.getenv("TRACK_IOU_THRESHOLD", "0.25"))
    )
    track_max_missed_frames: int = Field(
        default_factory=lambda: int(os.getenv("TRACK_MAX_MISSED_FRAMES", "12"))
    )
    duplicate_cooldown_seconds: float = Field(
        default_factory=lambda: float(os.getenv("DUPLICATE_COOLDOWN_SECONDS", "10.0"))
    )

    # Node API integration & offline queue (Phase 4)
    node_api_url: str = Field(default_factory=lambda: os.getenv("NODE_API_URL", "").rstrip("/"))
    device_api_key: str = Field(default_factory=lambda: os.getenv("DEVICE_API_KEY", ""))
    embeddings_sync_seconds: float = Field(
        default_factory=lambda: float(os.getenv("EMBEDDINGS_SYNC_SECONDS", "60.0"))
    )
    events_db_path: Path = Field(
        default_factory=lambda: Path(
            os.getenv("EVENTS_DB_PATH", str(BASE_DIR / "data" / "events.db"))
        )
    )

    # Local FastAPI protection
    worker_api_key: str = Field(default_factory=lambda: os.getenv("WORKER_API_KEY", "dev-worker-key"))
    show_preview: bool = Field(default_factory=lambda: _env_bool("SHOW_PREVIEW", True))


DETECTOR_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "face_detection_yunet/face_detection_yunet_2023mar.onnx"
)
RECOGNIZER_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    "face_recognition_sface/face_recognition_sface_2021dec.onnx"
)
UNKNOWN_LABEL = "Unknown"


def load_config() -> WorkerConfig:
    return WorkerConfig()
