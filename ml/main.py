"""CLI entrypoint for the local face recognition service."""

from __future__ import annotations

import argparse
from datetime import datetime
from pathlib import Path
import sys

import cv2

from config import (
    CAMERA_HEIGHT,
    CAMERA_WIDTH,
    CONSECUTIVE_FRAMES_REQUIRED,
    COOLDOWN_SECONDS,
    COSINE_THRESHOLD,
    DEFAULT_CAMERA_INDEX,
    DETECTOR_MODEL_PATH,
    DETECTOR_SCORE_THRESHOLD,
    FACES_DB_PATH,
    MAX_MISSED_FRAMES,
    MIN_FACE_SIZE,
    MIN_SHARPNESS,
    RECOGNIZER_MODEL_PATH,
    UNKNOWN_FRAMES_REQUIRED,
)
from recognizer import (
    FaceRecognitionError,
    FaceRecognizer,
    ImageReadError,
    ModelNotFoundError,
    MultipleFacesDetectedError,
    NoFaceDetectedError,
)
from storage import FaceStore, JSONFaceStore, StorageError
from tracker import RecognitionTracker


def _open_camera(
    camera_index: int,
    width: int = CAMERA_WIDTH,
    height: int = CAMERA_HEIGHT,
) -> cv2.VideoCapture | None:
    """Open the requested camera device and request the target resolution."""
    cap = cv2.VideoCapture(camera_index)
    if not cap.isOpened():
        cap.release()
        return None
    if width > 0:
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
    if height > 0:
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
    return cap


def _draw_box(
    frame,
    bbox: tuple[int, int, int, int],
    label: str,
    color: tuple[int, int, int],
) -> None:
    """Draw a bounding box and label onto a BGR frame."""
    x, y, w, h = bbox
    cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
    text_y = y - 10 if y - 10 > 15 else y + h + 20
    cv2.putText(
        frame,
        label,
        (x, text_y),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.65,
        color,
        2,
        cv2.LINE_AA,
    )


SUPPORTED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def _is_image_file(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in SUPPORTED_IMAGE_EXTENSIONS


def enroll_from_image(
    recognizer: FaceRecognizer,
    store: FaceStore,
    name: str,
    image_path: Path,
) -> int:
    """Enroll a single face sample from an image file."""
    try:
        image = recognizer.load_image(image_path)
        embedding = recognizer.enroll_image(image)
        total = store.add_embedding(name, embedding)
    except (ImageReadError, NoFaceDetectedError, MultipleFacesDetectedError, StorageError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(f"Enrolled '{name}' from {image_path} (total samples: {total}).")
    return 0


def enroll_from_folder(
    recognizer: FaceRecognizer,
    store: FaceStore,
    folder: Path,
) -> int:
    """Batch-enroll people from a folder.

    Supports both layouts in the same folder:
      1. Subfolders per person:  folder/Ayush/1.jpg, folder/Ayush/2.jpg
      2. Flat image files:       folder/Ayush.jpg, folder/Rohan.png
    """
    if not folder.exists():
        print(f"Error: Folder not found: {folder}", file=sys.stderr)
        return 1
    if not folder.is_dir():
        print(f"Error: Path is not a folder: {folder}", file=sys.stderr)
        return 1

    jobs: list[tuple[str, Path]] = []

    for entry in sorted(folder.iterdir(), key=lambda p: p.name.lower()):
        if entry.is_dir():
            person_name = entry.name.strip()
            if not person_name:
                continue
            for img in sorted(entry.iterdir(), key=lambda p: p.name.lower()):
                if _is_image_file(img):
                    jobs.append((person_name, img))
        elif _is_image_file(entry):
            person_name = entry.stem.strip()
            if person_name:
                jobs.append((person_name, entry))

    if not jobs:
        print(
            f"Error: No supported image files found in {folder}. "
            f"Supported: {', '.join(sorted(SUPPORTED_IMAGE_EXTENSIONS))}",
            file=sys.stderr,
        )
        return 1

    enrolled = 0
    skipped = 0
    people_enrolled: set[str] = set()

    print(f"Found {len(jobs)} image(s) in {folder}. Starting batch enrollment...")
    for person_name, image_path in jobs:
        try:
            image = recognizer.load_image(image_path)
            embedding = recognizer.enroll_image(image)
            total = store.add_embedding(person_name, embedding)
            enrolled += 1
            people_enrolled.add(person_name)
            print(f"  [OK]   '{person_name}' <- {image_path} (total samples: {total})")
        except (
            ImageReadError,
            NoFaceDetectedError,
            MultipleFacesDetectedError,
            StorageError,
        ) as exc:
            skipped += 1
            print(f"  [SKIP] '{person_name}' <- {image_path}: {exc}")

    print(
        f"\nBatch complete: {enrolled} sample(s) enrolled across "
        f"{len(people_enrolled)} person(s), {skipped} skipped."
    )
    return 0 if enrolled > 0 else 1


def enroll_from_camera(
    recognizer: FaceRecognizer,
    store: FaceStore,
    name: str,
    camera_index: int,
) -> int:
    """Interactively enroll one or more face samples from a webcam."""
    cap = _open_camera(camera_index)
    if cap is None:
        print(
            f"Error: Camera {camera_index} is unavailable. "
            "Check that it is connected and not used by another app.",
            file=sys.stderr,
        )
        return 1

    window_title = f"Enroll: {name} (SPACE=capture, q=quit)"
    captured_count = 0
    print(f"Camera opened for enrolling '{name}'. Press SPACE to capture, 'q' to quit.")

    try:
        while True:
            ret, frame = cap.read()
            if not ret or frame is None:
                print("Error: Failed to read frame from camera.", file=sys.stderr)
                return 1

            display = frame.copy()
            faces = recognizer.detect(frame)

            if len(faces) == 1:
                _draw_box(display, faces[0].bbox, "Ready (SPACE to capture)", (0, 200, 0))
            elif len(faces) == 0:
                cv2.putText(
                    display,
                    "No face detected",
                    (15, 30),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.75,
                    (0, 140, 255),
                    2,
                    cv2.LINE_AA,
                )
            else:
                for face in faces:
                    _draw_box(display, face.bbox, "Multiple faces", (0, 0, 255))
                cv2.putText(
                    display,
                    f"Show exactly 1 face (found {len(faces)})",
                    (15, 30),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.75,
                    (0, 0, 255),
                    2,
                    cv2.LINE_AA,
                )

            cv2.imshow(window_title, display)
            key = cv2.waitKey(1) & 0xFF

            if key == ord("q"):
                break
            if key == 32:  # SPACE
                try:
                    embedding = recognizer.enroll_image(frame)
                    total = store.add_embedding(name, embedding)
                    captured_count += 1
                    print(
                        f"Captured sample #{captured_count} for '{name}' "
                        f"(total stored: {total})."
                    )
                except (NoFaceDetectedError, MultipleFacesDetectedError, StorageError) as exc:
                    print(f"Capture skipped: {exc}")
    except KeyboardInterrupt:
        print("\nEnrollment interrupted.")
    finally:
        cap.release()
        cv2.destroyAllWindows()

    print(f"Done. Captured {captured_count} new sample(s) for '{name}'.")
    return 0


def run_live_recognition(
    recognizer: FaceRecognizer,
    store: FaceStore,
    camera_index: int,
    required_frames: int,
    cooldown_seconds: float,
    unknown_required_frames: int = UNKNOWN_FRAMES_REQUIRED,
    min_face_size: int = MIN_FACE_SIZE,
    min_sharpness: float = MIN_SHARPNESS,
    camera_width: int = CAMERA_WIDTH,
    camera_height: int = CAMERA_HEIGHT,
    focal_length_px: float | None = None,
) -> int:
    """Run live face recognition until 'q' is pressed or Ctrl+C."""
    try:
        gallery = store.load_all()
    except StorageError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    if not gallery:
        print(
            "Error: Face database is empty. Enroll at least one person first:\n"
            '  python main.py enroll --name "Ayush" --image photo.jpg\n'
            '  python main.py enroll --name "Ayush" --camera',
            file=sys.stderr,
        )
        return 1

    cap = _open_camera(camera_index, width=camera_width, height=camera_height)
    if cap is None:
        print(
            f"Error: Camera {camera_index} is unavailable. "
            "Check that it is connected and not used by another app.",
            file=sys.stderr,
        )
        return 1

    actual_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    actual_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tracker = RecognitionTracker(
        required_frames=required_frames,
        cooldown_seconds=cooldown_seconds,
        unknown_required_frames=unknown_required_frames,
        max_missed_frames=MAX_MISSED_FRAMES,
    )
    window_title = "Face Recognition (press q to quit)"
    total_samples = sum(len(samples) for samples in gallery.values())
    print(
        f"Loaded {len(gallery)} identity(ies) ({total_samples} sample(s)). "
        f"Camera={actual_w}x{actual_h}, threshold={recognizer.cosine_threshold:.3f}, "
        f"frames={required_frames}, unknown_frames={unknown_required_frames}, "
        f"cooldown={cooldown_seconds:.1f}s, min_face={min_face_size}px, "
        f"min_sharpness={min_sharpness:.1f}."
    )
    print("Starting live recognition. Press 'q' in the preview window or Ctrl+C to stop.")

    try:
        while True:
            ret, frame = cap.read()
            if not ret or frame is None:
                print("Error: Failed to read frame from camera.", file=sys.stderr)
                return 1

            faces = recognizer.detect(frame)
            frame_w = frame.shape[1]
            frame_results: list[tuple[str, float]] = []

            for face in faces:
                _, _, w, h = face.bbox
                distance_m = recognizer.estimate_distance_meters(
                    face.bbox,
                    frame_width=frame_w,
                    focal_length_px=focal_length_px,
                )
                dist_text = f" ~{distance_m:.1f}m" if distance_m is not None else ""

                if min_face_size > 0 and min(w, h) < min_face_size:
                    _draw_box(frame, face.bbox, f"Too far{dist_text}", (160, 160, 160))
                    continue

                if min_sharpness > 0.0:
                    sharpness = recognizer.face_sharpness(frame, face.bbox)
                    if sharpness < min_sharpness:
                        _draw_box(frame, face.bbox, f"Blurry{dist_text}", (0, 200, 255))
                        continue

                embedding = recognizer.extract_embedding(frame, face)
                match = recognizer.match(embedding, gallery)
                frame_results.append((match.name, match.score))

                color = (0, 200, 0) if match.is_match else (0, 0, 255)
                label = f"{match.name} ({match.score:.2f}){dist_text}"
                _draw_box(frame, face.bbox, label, color)

            events = tracker.update_frame(frame_results)
            for event in events:
                timestamp = datetime.now().strftime("%H:%M:%S")
                print(
                    f"[{timestamp}] Detected: {event.name} ({event.score:.3f})",
                    flush=True,
                )

            cv2.imshow(window_title, frame)
            if (cv2.waitKey(1) & 0xFF) == ord("q"):
                break
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        cap.release()
        cv2.destroyAllWindows()

    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Local face recognition service using OpenCV YuNet + SFace."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    # enroll command
    enroll_parser = subparsers.add_parser(
        "enroll", help="Enroll face sample(s) from an image, folder, or camera."
    )
    enroll_parser.add_argument(
        "--name",
        help='Person name (e.g., "Ayush"). Required for --image and --camera.',
    )
    source_group = enroll_parser.add_mutually_exclusive_group(required=True)
    source_group.add_argument(
        "--image", type=Path, help="Path to an image containing exactly one face."
    )
    source_group.add_argument(
        "--folder",
        type=Path,
        help=(
            "Path to a folder for batch enrollment "
            "(either folder/Name/photo.jpg or folder/Name.jpg)."
        ),
    )
    source_group.add_argument(
        "--camera",
        action="store_true",
        help="Capture sample(s) from the webcam (SPACE=capture, q=quit).",
    )
    enroll_parser.add_argument(
        "--camera-index",
        type=int,
        default=DEFAULT_CAMERA_INDEX,
        help=f"Camera device index (default: {DEFAULT_CAMERA_INDEX}).",
    )
    enroll_parser.add_argument(
        "--threshold",
        type=float,
        default=COSINE_THRESHOLD,
        help=f"Cosine similarity threshold (default: {COSINE_THRESHOLD}).",
    )
    enroll_parser.add_argument(
        "--db", type=Path, default=FACES_DB_PATH, help="Path to faces.json."
    )
    enroll_parser.add_argument(
        "--detector",
        type=Path,
        default=DETECTOR_MODEL_PATH,
        help="Path to YuNet ONNX model.",
    )
    enroll_parser.add_argument(
        "--recognizer",
        type=Path,
        default=RECOGNIZER_MODEL_PATH,
        help="Path to SFace ONNX model.",
    )

    # start command
    start_parser = subparsers.add_parser(
        "start", help="Start live face recognition from the camera."
    )
    start_parser.add_argument(
        "--camera-index",
        type=int,
        default=DEFAULT_CAMERA_INDEX,
        help=f"Camera device index (default: {DEFAULT_CAMERA_INDEX}).",
    )
    start_parser.add_argument(
        "--threshold",
        type=float,
        default=COSINE_THRESHOLD,
        help=f"Cosine similarity threshold (default: {COSINE_THRESHOLD}).",
    )
    start_parser.add_argument(
        "--frames",
        type=int,
        default=CONSECUTIVE_FRAMES_REQUIRED,
        help=(
            "Consecutive frames required before printing "
            f"(default: {CONSECUTIVE_FRAMES_REQUIRED})."
        ),
    )
    start_parser.add_argument(
        "--unknown-frames",
        type=int,
        default=UNKNOWN_FRAMES_REQUIRED,
        help=(
            "Consecutive frames required before printing Unknown "
            f"(default: {UNKNOWN_FRAMES_REQUIRED})."
        ),
    )
    start_parser.add_argument(
        "--min-face-size",
        type=int,
        default=MIN_FACE_SIZE,
        help=(
            "Ignore faces smaller than this many pixels (width or height) "
            f"(default: {MIN_FACE_SIZE})."
        ),
    )
    start_parser.add_argument(
        "--det-threshold",
        type=float,
        default=DETECTOR_SCORE_THRESHOLD,
        help=(
            "YuNet face detection confidence threshold; lower catches farther faces "
            f"(default: {DETECTOR_SCORE_THRESHOLD})."
        ),
    )
    start_parser.add_argument(
        "--width",
        type=int,
        default=CAMERA_WIDTH,
        help=f"Requested camera width in pixels (default: {CAMERA_WIDTH}).",
    )
    start_parser.add_argument(
        "--height",
        type=int,
        default=CAMERA_HEIGHT,
        help=f"Requested camera height in pixels (default: {CAMERA_HEIGHT}).",
    )
    start_parser.add_argument(
        "--focal-length",
        type=float,
        default=None,
        help=(
            "Optional calibrated camera focal length in pixels for distance estimation. "
            "Auto-estimated from frame width and 65° FOV if omitted."
        ),
    )
    start_parser.add_argument(
        "--min-sharpness",
        type=float,
        default=MIN_SHARPNESS,
        help=(
            "Skip blurry faces below this Laplacian variance "
            f"(default: {MIN_SHARPNESS}, try 30-50 for walking blur)."
        ),
    )
    start_parser.add_argument(
        "--cooldown",
        type=float,
        default=COOLDOWN_SECONDS,
        help=f"Seconds before repeating a name (default: {COOLDOWN_SECONDS}).",
    )
    start_parser.add_argument(
        "--db", type=Path, default=FACES_DB_PATH, help="Path to faces.json."
    )
    start_parser.add_argument(
        "--detector",
        type=Path,
        default=DETECTOR_MODEL_PATH,
        help="Path to YuNet ONNX model.",
    )
    start_parser.add_argument(
        "--recognizer",
        type=Path,
        default=RECOGNIZER_MODEL_PATH,
        help="Path to SFace ONNX model.",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "enroll" and args.folder is None:
        if not args.name or not args.name.strip():
            print(
                "Error: --name is required (and cannot be empty) for --image and --camera.",
                file=sys.stderr,
            )
            return 1

    if args.command == "start":
        if args.frames < 1:
            print("Error: --frames must be at least 1.", file=sys.stderr)
            return 1
        if args.unknown_frames < 1:
            print("Error: --unknown-frames must be at least 1.", file=sys.stderr)
            return 1
        if args.min_face_size < 0:
            print("Error: --min-face-size cannot be negative.", file=sys.stderr)
            return 1
        if args.min_sharpness < 0:
            print("Error: --min-sharpness cannot be negative.", file=sys.stderr)
            return 1
        if args.cooldown < 0:
            print("Error: --cooldown cannot be negative.", file=sys.stderr)
            return 1

    try:
        recognizer = FaceRecognizer(
            detector_path=args.detector,
            recognizer_path=args.recognizer,
            score_threshold=getattr(args, "det_threshold", DETECTOR_SCORE_THRESHOLD),
            cosine_threshold=args.threshold,
        )
    except (ModelNotFoundError, FaceRecognitionError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    store = JSONFaceStore(args.db)

    if args.command == "enroll":
        if args.folder is not None:
            return enroll_from_folder(recognizer, store, args.folder)
        if args.image is not None:
            return enroll_from_image(recognizer, store, args.name.strip(), args.image)
        return enroll_from_camera(recognizer, store, args.name.strip(), args.camera_index)

    if args.command == "start":
        return run_live_recognition(
            recognizer=recognizer,
            store=store,
            camera_index=args.camera_index,
            required_frames=args.frames,
            cooldown_seconds=args.cooldown,
            unknown_required_frames=args.unknown_frames,
            min_face_size=args.min_face_size,
            min_sharpness=args.min_sharpness,
            camera_width=args.width,
            camera_height=args.height,
            focal_length_px=args.focal_length,
        )

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
