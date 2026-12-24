"""Phase 1 CLI for the Truehrs Python worker.

Commands:
    python main.py enroll --name "Ayush" --image photo.jpg
    python main.py enroll --name "Ayush" --camera
    python main.py enroll --folder photos
    python main.py start [--source 0 | rtsp://...] [--no-preview]
"""

from __future__ import annotations

import argparse
from datetime import datetime
from pathlib import Path
import sys
import time

import cv2

from camera import LatestFrameCamera
from config import WorkerConfig, load_config
from recognizer import (
    FaceRecognizer,
    ImageReadError,
    ModelNotFoundError,
    MultipleFacesDetectedError,
    NoFaceDetectedError,
)
from storage import JSONFaceStore, StorageError
from tracker import FaceTracker

SUPPORTED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def _draw_box(
    frame,
    bbox: tuple[int, int, int, int],
    label: str,
    color: tuple[int, int, int],
) -> None:
    x, y, w, h = bbox
    cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
    text_y = y - 10 if y - 10 > 15 else y + h + 20
    cv2.putText(
        frame,
        label,
        (x, text_y),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.6,
        color,
        2,
        cv2.LINE_AA,
    )


def _is_image(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in SUPPORTED_IMAGE_EXTENSIONS


def enroll_image(recognizer: FaceRecognizer, store: JSONFaceStore, name: str, path: Path) -> int:
    try:
        image = recognizer.load_image(path)
        embedding = recognizer.embed_single_face(image)
        total = store.add_embedding(name, embedding)
    except (ImageReadError, NoFaceDetectedError, MultipleFacesDetectedError, StorageError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    print(f"Enrolled '{name}' from {path} (total samples: {total}).")
    return 0


def enroll_folder(recognizer: FaceRecognizer, store: JSONFaceStore, folder: Path) -> int:
    if not folder.is_dir():
        print(f"Error: Not a directory: {folder}", file=sys.stderr)
        return 1

    jobs: list[tuple[str, Path]] = []
    for entry in sorted(folder.iterdir(), key=lambda p: p.name.lower()):
        if entry.is_dir() and entry.name.strip():
            for img in sorted(entry.iterdir(), key=lambda p: p.name.lower()):
                if _is_image(img):
                    jobs.append((entry.name.strip(), img))
        elif _is_image(entry) and entry.stem.strip():
            jobs.append((entry.stem.strip(), entry))

    if not jobs:
        print(f"Error: No supported images found in {folder}.", file=sys.stderr)
        return 1

    enrolled = 0
    skipped = 0
    for person, img_path in jobs:
        try:
            image = recognizer.load_image(img_path)
            embedding = recognizer.embed_single_face(image)
            total = store.add_embedding(person, embedding)
            enrolled += 1
            print(f"  [OK]   '{person}' <- {img_path} (total: {total})")
        except (
            ImageReadError,
            NoFaceDetectedError,
            MultipleFacesDetectedError,
            StorageError,
        ) as exc:
            skipped += 1
            print(f"  [SKIP] '{person}' <- {img_path}: {exc}")

    print(f"Batch complete: {enrolled} enrolled, {skipped} skipped.")
    return 0 if enrolled > 0 else 1


def enroll_camera(
    recognizer: FaceRecognizer,
    store: JSONFaceStore,
    name: str,
    cfg: WorkerConfig,
    max_samples: int = 3,
) -> int:
    camera = LatestFrameCamera(
        source=cfg.camera_source,
        width=cfg.camera_width,
        height=cfg.camera_height,
        reconnect_seconds=cfg.camera_reconnect_seconds,
    )
    if not camera.start(wait_timeout=5.0):
        print(f"Error: Camera '{cfg.camera_source}' unavailable.", file=sys.stderr)
        camera.stop()
        return 1

    captured = 0
    last_id = -1
    print(f"Enrolling '{name}' (up to {max_samples} samples). Press SPACE to capture, q to quit.")
    try:
        while captured < max_samples:
            frame_id, frame = camera.read_latest(last_id)
            if frame is None:
                time.sleep(0.01)
                continue
            last_id = frame_id

            display = frame.copy()
            faces = recognizer.detect(frame)
            if len(faces) == 1:
                _draw_box(
                    display,
                    faces[0].bbox,
                    f"Ready ({captured}/{max_samples}) - SPACE",
                    (0, 200, 0),
                )
            elif len(faces) == 0:
                cv2.putText(
                    display, "No face detected", (15, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.75, (0, 140, 255), 2, cv2.LINE_AA,
                )
            else:
                for f in faces:
                    _draw_box(display, f.bbox, "Multiple faces", (0, 0, 255))

            cv2.imshow(f"Enroll: {name}", display)
            key = cv2.waitKey(1) & 0xFF
            if key == ord("q"):
                break
            if key == 32:  # SPACE
                try:
                    embedding = recognizer.embed_single_face(frame)
                    total = store.add_embedding(name, embedding)
                    captured += 1
                    print(f"Captured sample {captured}/{max_samples} for '{name}' (total: {total}).")
                except (NoFaceDetectedError, MultipleFacesDetectedError, StorageError) as exc:
                    print(f"Skipped: {exc}")
    except KeyboardInterrupt:
        print("\nEnrollment interrupted.")
    finally:
        camera.stop()
        cv2.destroyAllWindows()

    print(f"Done. Captured {captured} sample(s) for '{name}'.")
    return 0


def start_live(
    recognizer: FaceRecognizer,
    store: JSONFaceStore,
    cfg: WorkerConfig,
    show_preview: bool,
) -> int:
    try:
        gallery = store.load_all()
    except StorageError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    if not gallery:
        print(
            "Error: Local face database is empty. Enroll someone first:\n"
            '  python main.py enroll --name "Ayush" --camera',
            file=sys.stderr,
        )
        return 1

    camera = LatestFrameCamera(
        source=cfg.camera_source,
        width=cfg.camera_width,
        height=cfg.camera_height,
        reconnect_seconds=cfg.camera_reconnect_seconds,
    )
    if not camera.start(wait_timeout=5.0):
        print(f"Error: Camera '{cfg.camera_source}' unavailable.", file=sys.stderr)
        camera.stop()
        return 1

    tracker = FaceTracker(
        confirm_frames=cfg.confirm_frames,
        iou_threshold=cfg.track_iou_threshold,
        max_missed_frames=cfg.track_max_missed_frames,
        duplicate_cooldown_seconds=cfg.duplicate_cooldown_seconds,
    )
    print(
        f"Loaded {len(gallery)} identity(ies). Source='{cfg.camera_source}', "
        f"threshold={cfg.cosine_threshold:.3f}, margin={cfg.min_score_margin:.2f}, "
        f"confirm={cfg.confirm_frames} frames, cooldown={cfg.duplicate_cooldown_seconds:.1f}s, "
        f"min_face={cfg.min_face_size}px, min_sharpness={cfg.min_sharpness:.1f}, "
        f"max_yaw={cfg.max_yaw_ratio:.2f}. Press 'q' or Ctrl+C to stop."
    )
    last_id = -1
    try:
        while True:
            frame_id, frame = camera.read_latest(last_id)
            if frame is None:
                time.sleep(0.005)
                continue
            last_id = frame_id

            faces = recognizer.detect(frame)
            frame_w = frame.shape[1]
            local_time = datetime.now().strftime("%H:%M:%S")

            assignments = tracker.update([face.bbox for face in faces])
            for det_idx, track in assignments:
                face = faces[det_idx]
                distance_m = recognizer.estimate_distance_meters(
                    face.bbox,
                    frame_width=frame_w,
                    face_width_m=cfg.average_face_width_m,
                    hfov_deg=cfg.default_hfov_deg,
                )
                dist_text = f" ~{distance_m:.1f}m" if distance_m is not None else ""

                # Already confirmed on this track — skip re-embedding and never emit twice
                if track.emitted:
                    if show_preview:
                        label = f"#{track.track_id} {track.confirmed_user} ({track.confirmed_score:.2f}){dist_text}"
                        _draw_box(frame, face.bbox, label, (0, 200, 0))
                    continue

                quality = recognizer.check_quality(
                    frame,
                    face,
                    min_face_size=cfg.min_face_size,
                    min_sharpness=cfg.min_sharpness,
                    max_yaw_ratio=cfg.max_yaw_ratio,
                )
                if not quality.ok:
                    if show_preview:
                        _draw_box(frame, face.bbox, f"#{track.track_id} {quality.reason}{dist_text}", (0, 200, 255))
                    continue

                embedding = recognizer.extract_embedding(frame, face)
                match = recognizer.match(embedding, gallery)
                event = tracker.record_match(
                    track=track,
                    user_id=match.name,
                    score=match.score,
                    is_match=match.is_match,
                )

                if event is not None:
                    print(
                        f"[{local_time}] Detected: {event.user_id} ({event.score:.3f}) "
                        f"[track #{track.track_id}, eventId={event.event_id[:8]}]",
                        flush=True,
                    )

                if show_preview:
                    if track.emitted and track.confirmed_user:
                        color = (0, 200, 0)
                        label = f"#{track.track_id} {track.confirmed_user} ({track.confirmed_score:.2f}){dist_text}"
                    elif match.is_match:
                        color = (0, 200, 120)
                        label = (
                            f"#{track.track_id} {match.name} "
                            f"({len(track.votes)}/{cfg.confirm_frames}){dist_text}"
                        )
                    else:
                        color = (0, 0, 255)
                        label = f"#{track.track_id} Unknown ({match.score:.2f}){dist_text}"
                    _draw_box(frame, face.bbox, label, color)

            if show_preview:
                cv2.imshow("Truehrs Worker - Phase 2 (q to quit)", frame)
                if (cv2.waitKey(1) & 0xFF) == ord("q"):
                    break
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        camera.stop()
        if show_preview:
            cv2.destroyAllWindows()
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Truehrs walk-through face recognition worker.")
    sub = parser.add_subparsers(dest="command", required=True)

    enroll = sub.add_parser("enroll", help="Enroll face embedding(s) into local JSON file.")
    enroll.add_argument("--name", help="Person name (required for --image and --camera).")
    src = enroll.add_mutually_exclusive_group(required=True)
    src.add_argument("--image", type=Path, help="Single-face image path.")
    src.add_argument("--folder", type=Path, help="Folder of images (Name/1.jpg or Name.jpg).")
    src.add_argument("--camera", action="store_true", help="Capture up to 3 samples from camera.")
    enroll.add_argument("--source", help="Webcam index or RTSP URL override.")
    enroll.add_argument("--db", type=Path, help="Path to local faces.json override.")

    start = sub.add_parser("start", help="Run live multi-face recognition.")
    start.add_argument("--source", help="Webcam index or RTSP URL override.")
    start.add_argument("--threshold", type=float, help="Cosine similarity threshold override.")
    start.add_argument("--min-margin", type=float, help="Minimum gap above 2nd-best match.")
    start.add_argument("--min-face-size", type=int, help="Minimum face width/height in px.")
    start.add_argument("--min-sharpness", type=float, help="Minimum Laplacian sharpness.")
    start.add_argument("--max-yaw", type=float, help="Maximum nose-offset yaw ratio.")
    start.add_argument("--confirm-frames", type=int, help="Agreeing good frames required per track.")
    start.add_argument("--cooldown", type=float, help="Duplicate cooldown seconds per identity.")
    start.add_argument("--no-preview", action="store_true", help="Disable OpenCV preview window.")
    start.add_argument("--db", type=Path, help="Path to local faces.json override.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    cfg = load_config()

    if args.source is not None:
        cfg.camera_source = args.source
    if args.db is not None:
        cfg.faces_db_path = args.db

    if args.command == "start":
        if args.threshold is not None:
            cfg.cosine_threshold = args.threshold
        if args.min_margin is not None:
            cfg.min_score_margin = args.min_margin
        if args.min_face_size is not None:
            cfg.min_face_size = args.min_face_size
        if args.min_sharpness is not None:
            cfg.min_sharpness = args.min_sharpness
        if args.max_yaw is not None:
            cfg.max_yaw_ratio = args.max_yaw
        if args.confirm_frames is not None:
            cfg.confirm_frames = args.confirm_frames
        if args.cooldown is not None:
            cfg.duplicate_cooldown_seconds = args.cooldown

    if args.command == "enroll" and args.folder is None:
        if not args.name or not args.name.strip():
            print("Error: --name is required for --image and --camera.", file=sys.stderr)
            return 1

    try:
        recognizer = FaceRecognizer(
            detector_path=cfg.detector_model,
            recognizer_path=cfg.recognizer_model,
            score_threshold=cfg.detector_score_threshold,
            nms_threshold=cfg.detector_nms_threshold,
            top_k=cfg.detector_top_k,
            cosine_threshold=cfg.cosine_threshold,
            min_score_margin=cfg.min_score_margin,
        )
    except ModelNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    store = JSONFaceStore(cfg.faces_db_path)

    if args.command == "enroll":
        if args.folder is not None:
            return enroll_folder(recognizer, store, args.folder)
        if args.image is not None:
            return enroll_image(recognizer, store, args.name.strip(), args.image)
        return enroll_camera(recognizer, store, args.name.strip(), cfg)

    return start_live(recognizer, store, cfg, show_preview=not args.no_preview and cfg.show_preview)


if __name__ == "__main__":
    raise SystemExit(main())
