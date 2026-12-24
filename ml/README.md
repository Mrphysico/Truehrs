# Local Face Recognition Service (`ml/`)

Python-only face recognition service built with OpenCV's **YuNet** (`FaceDetectorYN`) and **SFace** (`FaceRecognizerSF`) ONNX models from the official OpenCV Zoo.

## Folder Structure

```text
ml/
├── config.py          # Paths, model URLs, default thresholds, debounce settings
├── recognizer.py      # YuNet detection, SFace embedding extraction, cosine matching
├── storage.py         # FaceStore interface + JSONFaceStore (data/faces.json)
├── tracker.py         # Consecutive-frame confirmation and cooldown tracker
├── main.py            # CLI entrypoint (enroll, start)
├── api.py             # FastAPI HTTP wrapper (/health, /faces, /enroll, /recognize)
├── requirements.txt   # opencv-python, numpy, fastapi, uvicorn, python-multipart
├── .gitignore         # Ignores venv, caches, ONNX models, data/faces.json
├── models/            # Downloaded OpenCV Zoo ONNX models go here
└── data/              # Auto-created; stores faces.json
```

## Setup

### 1. Create a virtual environment and install dependencies

From the `ml/` folder:

```powershell
cd ml
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Download OpenCV Zoo ONNX models

Place both models inside `ml/models/`:

- `face_detection_yunet_2023mar.onnx`
- `face_recognition_sface_2021dec.onnx`

**PowerShell:**

```powershell
New-Item -ItemType Directory -Force -Path models | Out-Null
Invoke-WebRequest `
  -Uri "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" `
  -OutFile "models/face_detection_yunet_2023mar.onnx"
Invoke-WebRequest `
  -Uri "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" `
  -OutFile "models/face_recognition_sface_2021dec.onnx"
```

**macOS / Linux / Git Bash (`curl`):**

```bash
mkdir -p models
curl -L -o models/face_detection_yunet_2023mar.onnx \
  https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx
curl -L -o models/face_recognition_sface_2021dec.onnx \
  https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx
```

## Run Commands

```bash
# 1. Enroll from an image (must contain exactly 1 face)
python main.py enroll --name "Ayush" --image photo.jpg

# 2. Batch-enroll everyone at once from a folder
#    Supports folder/Ayush/1.jpg (multiple samples) AND folder/Ayush.jpg
python main.py enroll --folder photos

# 3. Enroll from camera (SPACE captures a sample, q quits)
python main.py enroll --name "Ayush" --camera

# 4. Start live recognition (press q or Ctrl+C to stop)
python main.py start
```

### Optional flags

```bash
python main.py start --threshold 0.363 --frames 5 --cooldown 10 --camera-index 0
python main.py enroll --name "Ayush" --image photo2.jpg --db data/faces.json
```

## HTTP API (FastAPI)

Start the server from inside `ml/`:

```powershell
uvicorn api:app --reload --port 8000
```

Interactive docs (Swagger UI): `http://localhost:8000/docs`

### Endpoints
- `GET /health` — model load status, DB counts, default threshold
- `GET /faces` — enrolled identities and sample counts
- `POST /enroll` — `multipart/form-data` with `name` and `image` (must contain 1 face)
- `POST /recognize` — `multipart/form-data` with `image` (optional query params: `threshold`, `min_face_size`, `min_sharpness`, `focal_length`)

## Future Backend / Database Migration

- **Node backend**: Call the FastAPI endpoints directly from Node (or handle attendance logging in Node when `is_match` is `true`).
- **PostgreSQL**: Implement a new `PostgresFaceStore(FaceStore)` subclass in `storage.py` (for example using `pgvector`) and pass it into `create_app(store=...)`.

## Test Checklist

- [ ] **Missing model files**: Run `python main.py start` without models in `models/`; verify clear error with download URLs.
- [ ] **Empty database**: With models present and no `data/faces.json`, run `python main.py start`; verify it reports an empty database and exits cleanly.
- [ ] **Unreadable image**: Run `python main.py enroll --name "Test" --image missing.jpg` and with a non-image file (e.g., `.txt`); verify clear error.
- [ ] **No face / multiple faces**: Enroll an image with 0 faces and one with 2+ faces; verify both are rejected.
- [ ] **Single-face image enrollment**: Enroll a clear headshot; verify `data/faces.json` is created.
- [ ] **Multiple samples per name**: Enroll a second image or camera sample for the same `--name`; verify sample count increments instead of overwriting.
- [ ] **Camera enrollment**: Run `--camera`, press `SPACE` with 1 face (saved), with 0 faces (skipped), and `q` to quit.
- [ ] **Camera unavailable**: Run with `--camera-index 99`; verify clear error without traceback.
- [ ] **Live recognition (known)**: Run `python main.py start`; verify green box around face and `[HH:MM:SS] Detected: <name> (<score>)` prints only after 5 consecutive frames.
- [ ] **Cooldown**: Stay in front of camera for 15+ seconds; verify the same name is not printed again within 10 seconds.
- [ ] **Unknown face**: Test an unenrolled person (or raise `--threshold 0.99`); verify red box and `Unknown` output.
- [ ] **Clean exit**: Stop `start` with `q` and with `Ctrl+C`; verify camera light turns off and window closes cleanly.
