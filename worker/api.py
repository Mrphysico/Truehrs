"""Protected local HTTP API for the Truehrs Python worker.

Endpoints:
    GET  /health      - model status and version (protected by X-API-Key)
    POST /face/embed  - accept image with exactly one face, return embedding
                        (never stores images)

Run from inside `worker/`:
    uvicorn api:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import hmac
from typing import Any

import cv2
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
import numpy as np

from config import WorkerConfig, load_config
from recognizer import (
    FaceRecognizer,
    ModelNotFoundError,
    MultipleFacesDetectedError,
    NoFaceDetectedError,
)


def _decode_image_bytes(data: bytes) -> np.ndarray:
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")
    arr = np.frombuffer(data, dtype=np.uint8)
    image = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if image is None or image.size == 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid image. Upload JPEG, PNG, BMP, or WebP.",
        )
    return image


def create_app(
    config: WorkerConfig | None = None,
    recognizer: FaceRecognizer | None = None,
) -> FastAPI:
    cfg = config or load_config()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.config = cfg
        if recognizer is not None:
            app.state.recognizer = recognizer
            app.state.model_error = None
        else:
            try:
                app.state.recognizer = FaceRecognizer(
                    detector_path=cfg.detector_model,
                    recognizer_path=cfg.recognizer_model,
                    score_threshold=cfg.detector_score_threshold,
                    nms_threshold=cfg.detector_nms_threshold,
                    top_k=cfg.detector_top_k,
                    cosine_threshold=cfg.cosine_threshold,
                    min_score_margin=cfg.min_score_margin,
                )
                app.state.model_error = None
            except ModelNotFoundError as exc:
                app.state.recognizer = None
                app.state.model_error = str(exc)
        yield

    app = FastAPI(
        title="Truehrs Worker API",
        version="1.0.0",
        description="Local key-protected face embedding service (never stores images).",
        lifespan=lifespan,
    )

    def require_api_key(x_api_key: str | None = Header(default=None)) -> None:
        expected = app.state.config.worker_api_key
        if not x_api_key or not hmac.compare_digest(x_api_key, expected):
            raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key.")

    @app.get("/health", dependencies=[Depends(require_api_key)])
    def health() -> dict[str, Any]:
        rec: FaceRecognizer | None = getattr(app.state, "recognizer", None)
        return {
            "status": "ok" if rec is not None else "degraded",
            "models_loaded": rec is not None,
            "model": FaceRecognizer.MODEL_NAME,
            "model_error": getattr(app.state, "model_error", None),
        }

    @app.post("/face/embed", dependencies=[Depends(require_api_key)])
    async def face_embed(
        image: UploadFile = File(..., description="Image containing exactly one face"),
    ) -> dict[str, Any]:
        rec: FaceRecognizer | None = getattr(app.state, "recognizer", None)
        if rec is None:
            raise HTTPException(
                status_code=503,
                detail=getattr(app.state, "model_error", "ONNX models not loaded."),
            )

        raw_bytes = await image.read()
        bgr = _decode_image_bytes(raw_bytes)
        try:
            embedding = rec.embed_single_face(bgr)
        except (NoFaceDetectedError, MultipleFacesDetectedError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        return {
            "model": FaceRecognizer.MODEL_NAME,
            "dimensions": int(embedding.shape[0]),
            "embedding": [float(v) for v in embedding],
        }

    return app


app = create_app()
