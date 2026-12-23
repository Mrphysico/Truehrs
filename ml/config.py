"""Configuration defaults for the local face recognition service."""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
DATA_DIR = BASE_DIR / "data"

DETECTOR_MODEL_FILENAME = "face_detection_yunet_2023mar.onnx"
RECOGNIZER_MODEL_FILENAME = "face_recognition_sface_2021dec.onnx"

DETECTOR_MODEL_PATH = MODELS_DIR / DETECTOR_MODEL_FILENAME
RECOGNIZER_MODEL_PATH = MODELS_DIR / RECOGNIZER_MODEL_FILENAME
FACES_DB_PATH = DATA_DIR / "faces.json"

DETECTOR_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    f"face_detection_yunet/{DETECTOR_MODEL_FILENAME}"
)
RECOGNIZER_MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/"
    f"face_recognition_sface/{RECOGNIZER_MODEL_FILENAME}"
)

# YuNet detection parameters
DETECTOR_SCORE_THRESHOLD = 0.7  # Lowered from 0.9 to catch smaller/distant faces
DETECTOR_NMS_THRESHOLD = 0.3
DETECTOR_TOP_K = 5000

# SFace cosine similarity threshold (official OpenCV Zoo recommendation)
COSINE_THRESHOLD = 0.363

# Live recognition stability / deduplication defaults
CONSECUTIVE_FRAMES_REQUIRED = 5
UNKNOWN_FRAMES_REQUIRED = 10
COOLDOWN_SECONDS = 10.0
MIN_FACE_SIZE = 28       # Minimum face size (px); smaller lets distant faces match
MIN_SHARPNESS = 0.0      # Optional Laplacian variance filter (e.g. 30-50 for motion blur)
MAX_MISSED_FRAMES = 2    # Tolerate brief 1-2 frame blur without resetting streak

# Camera capture resolution (higher resolution greatly increases detection range)
CAMERA_WIDTH = 1280
CAMERA_HEIGHT = 720

# Approximate pinhole-camera distance estimation
AVERAGE_FACE_WIDTH_M = 0.145      # Average adult face width in meters (~14.5 cm)
DEFAULT_HORIZONTAL_FOV_DEG = 65.0  # Typical laptop/USB webcam horizontal FOV

DEFAULT_CAMERA_INDEX = 0
UNKNOWN_LABEL = "Unknown"
