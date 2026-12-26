# Truehrs — Walk-Through Face Attendance System

```text
camera -> Python worker (local PC) -> Node API (Render) -> PostgreSQL
```

Monorepo layout:
- [frontend/](frontend/README.md) — React HR dashboard, employee lifecycle and organization management.
- `worker/` — Local Python 3.11+ worker (YuNet + SFace, FastAPI `/health` & `/face/embed`, CLI)
- `server/` — Node 22+ Express + TypeScript + Prisma + PostgreSQL API *(Phase 3+)*

## Phases
1. **Worker (current)**: local JSON enrollment, multi-face recognition, quality gates, latest-frame camera/RTSP reader, key-protected FastAPI `/health` & `/face/embed`.
2. **Worker**: IoU/centroid tracking, 3 agreeing good frames per track, margin check, duplicate prevention.
3. **Node API**: Prisma schema, auth, users, faces (with consent).
4. **Integration**: worker SQLite retry queue, 60s embedding sync, `enroll --user <id>`, sessions & attendance.
5. **Production**: reports, CSV export, tests, Render deployment.

## Quick Start (Phase 3 — Node API)

```powershell
cd server
copy .env.example .env
# Set DATABASE_URL to your PostgreSQL instance, then:
npm install
npx prisma migrate deploy
npm run prisma:seed
npm run dev
```

Health check: `http://localhost:4000/api/health`.

## Quick Start (Phase 1–2 — Worker)

```powershell
cd worker
copy .env.example .env
pip install -r requirements.txt

# Enroll from image, folder, or camera (up to 3 samples)
python main.py enroll --name "Ayush" --image photo.jpg
python main.py enroll --folder photos
python main.py enroll --name "Ayush" --camera

# Start live multi-face recognition (press q or Ctrl+C to stop)
python main.py start

# Start protected local embedding API
uvicorn api:app --host 127.0.0.1 --port 8000
```

Header required for the local API: `X-API-Key: <WORKER_API_KEY>`.
