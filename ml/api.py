"""FastAPI HTTP wrapper around the local face recognition service.

Run from inside `ml/`:
    uvicorn api:app --reload --port 8000

Interactive API docs:
    http://localhost:8000/docs
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

import cv2
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
import numpy as np

from config import (
    COSINE_THRESHOLD,
    DETECTOR_MODEL_PATH,
    DETECTOR_SCORE_THRESHOLD,
    FACES_DB_PATH,
    MIN_FACE_SIZE,
    MIN_SHARPNESS,
    RECOGNIZER_MODEL_PATH,
)
from recognizer import (
    FaceRecognizer,
    ModelNotFoundError,
    MultipleFacesDetectedError,
    NoFaceDetectedError,
)
from storage import FaceStore, JSONFaceStore, StorageError


def _decode_image_bytes(data: bytes) -> np.ndarray:
    """Decode raw uploaded image bytes into an OpenCV BGR array."""
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    buffer = np.frombuffer(data, dtype=np.uint8)
    image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    if image is None or image.size == 0:
        raise HTTPException(
            status_code=400,
            detail="Unable to decode image. Upload a valid JPEG, PNG, BMP, or WebP file.",
        )
    return image


def create_app(
    recognizer: FaceRecognizer | None = None,
    store: FaceStore | None = None,
) -> FastAPI:
    """Create and configure the FastAPI application.

    Accepts optional `recognizer` and `store` instances so tests or future
    deployments (e.g., PostgresFaceStore) can inject their own implementations.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if recognizer is not None:
            app.state.recognizer = recognizer
            app.state.model_error = None
        else:
            try:
                app.state.recognizer = FaceRecognizer(
                    detector_path=DETECTOR_MODEL_PATH,
                    recognizer_path=RECOGNIZER_MODEL_PATH,
                    score_threshold=DETECTOR_SCORE_THRESHOLD,
                    cosine_threshold=COSINE_THRESHOLD,
                )
                app.state.model_error = None
            except ModelNotFoundError as exc:
                app.state.recognizer = None
                app.state.model_error = str(exc)

        app.state.store = store if store is not None else JSONFaceStore(FACES_DB_PATH)
        yield

    app = FastAPI(
        title="Truehrs Face Recognition API",
        version="1.0.0",
        description="Local HTTP API wrapping OpenCV YuNet + SFace recognition.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],  # Tighten this to your frontend/Node origin in production
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def _get_recognizer() -> FaceRecognizer:
        rec: FaceRecognizer | None = getattr(app.state, "recognizer", None)
        if rec is None:
            detail = getattr(app.state, "model_error", "ONNX models are not loaded.")
            raise HTTPException(status_code=503, detail=detail)
        return rec

    def _get_store() -> FaceStore:
        return app.state.store

    @app.get("/health")
    def health() -> dict[str, Any]:
        rec: FaceRecognizer | None = getattr(app.state, "recognizer", None)
        face_store = _get_store()
        try:
            gallery = face_store.load_all()
            db_error = None
        except StorageError as exc:
            gallery = {}
            db_error = str(exc)

        return {
            "status": "ok" if (rec is not None and db_error is None) else "degraded",
            "models_loaded": rec is not None,
            "model_error": getattr(app.state, "model_error", None),
            "db_error": db_error,
            "identities": len(gallery),
            "total_samples": sum(len(samples) for samples in gallery.values()),
            "threshold": rec.cosine_threshold if rec is not None else COSINE_THRESHOLD,
        }

    @app.get("/faces")
    def list_faces() -> dict[str, Any]:
        face_store = _get_store()
        try:
            gallery = face_store.load_all()
        except StorageError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        identities = [
            {"name": name, "samples": len(gallery[name])}
            for name in sorted(gallery.keys())
        ]
        return {
            "total_identities": len(identities),
            "total_samples": sum(item["samples"] for item in identities),
            "identities": identities,
        }

    @app.post("/enroll", status_code=201)
    async def enroll(
        name: str = Form(..., description="Person's name"),
        image: UploadFile = File(..., description="Image containing exactly one face"),
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="Name cannot be empty.")

        rec = _get_recognizer()
        face_store = _get_store()

        raw_bytes = await image.read()
        bgr_image = _decode_image_bytes(raw_bytes)

        try:
            embedding = rec.enroll_image(bgr_image)
        except NoFaceDetectedError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except MultipleFacesDetectedError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        try:
            total_samples = face_store.add_embedding(clean_name, embedding)
        except StorageError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        return {
            "name": clean_name,
            "total_samples": total_samples,
            "message": f"Enrolled '{clean_name}' (total samples: {total_samples}).",
        }

    @app.post("/recognize")
    async def recognize(
        image: UploadFile = File(..., description="Camera frame or image to scan"),
        threshold: float | None = Query(
            default=None,
            ge=-1.0,
            le=1.0,
            description="Optional cosine similarity threshold override.",
        ),
        min_face_size: int = Query(
            default=MIN_FACE_SIZE,
            ge=0,
            description="Ignore faces smaller than this many pixels (width or height).",
        ),
        min_sharpness: float = Query(
            default=MIN_SHARPNESS,
            ge=0.0,
            description="Skip blurry faces below this Laplacian variance.",
        ),
        focal_length: float | None = Query(
            default=None,
            gt=0.0,
            description="Optional calibrated camera focal length in pixels.",
        ),
    ) -> dict[str, Any]:
        rec = _get_recognizer()
        face_store = _get_store()

        raw_bytes = await image.read()
        bgr_image = _decode_image_bytes(raw_bytes)
        frame_h, frame_w = bgr_image.shape[:2]

        try:
            gallery = face_store.load_all()
        except StorageError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        if not gallery:
            return {
                "database_empty": True,
                "frame_width": frame_w,
                "frame_height": frame_h,
                "threshold": rec.cosine_threshold if threshold is None else threshold,
                "count": 0,
                "faces": [],
            }

        active_threshold = rec.cosine_threshold if threshold is None else float(threshold)
        detected_faces = rec.detect(bgr_image)
        results: list[dict[str, Any]] = []

        for face in detected_faces:
            x, y, w, h = face.bbox
            distance_m = rec.estimate_distance_meters(
                face.bbox,
                frame_width=frame_w,
                focal_length_px=focal_length,
            )
            rounded_distance = round(distance_m, 2) if distance_m is not None else None

            if min_face_size > 0 and min(w, h) < min_face_size:
                results.append(
                    {
                        "status": "too_far",
                        "name": None,
                        "score": None,
                        "is_match": False,
                        "bbox": {"x": x, "y": y, "w": w, "h": h},
                        "confidence": round(face.confidence, 4),
                        "distance_m": rounded_distance,
                    }
                )
                continue

            if min_sharpness > 0.0:
                sharpness = rec.face_sharpness(bgr_image, face.bbox)
                if sharpness < min_sharpness:
                    results.append(
                        {
                            "status": "blurry",
                            "name": None,
                            "score": None,
                            "is_match": False,
                            "bbox": {"x": x, "y": y, "w": w, "h": h},
                            "confidence": round(face.confidence, 4),
                            "distance_m": rounded_distance,
                        }
                    )
                    continue

            embedding = rec.extract_embedding(bgr_image, face)
            match = rec.match(embedding, gallery, threshold=active_threshold)

            results.append(
                {
                    "status": "ok",
                    "name": match.name,
                    "score": round(match.score, 4),
                    "is_match": match.is_match,
                    "bbox": {"x": x, "y": y, "w": w, "h": h},
                    "confidence": round(face.confidence, 4),
                    "distance_m": rounded_distance,
                }
            )

        return {
            "database_empty": False,
            "frame_width": frame_w,
            "frame_height": frame_h,
            "threshold": active_threshold,
            "count": len(results),
            "faces": results,
        }

    return app


app = create_app()
