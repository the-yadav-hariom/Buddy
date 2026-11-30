# BUDDY V2.4-PROD — Real-Time Biometric Face Recognition & Recruitment Platform

Production-grade, real-time face recognition attendance, unknown cluster review, and candidate WhatsApp dispatch platform built with the **Cobalt Trust** UI design system.

## Architecture

```mermaid
flowchart LR
  Cam["Webcam / RTSP IP Camera"] -->|"WS frames (3-5 FPS) / ffmpeg"| API["Node.js 24 TypeScript API (/service)"]
  API -->|"POST /embed"| FaceSvc["Python FastAPI InsightFace (/face-service)"]
  API -->|"Cosine HNSW Search"| DB["PostgreSQL 16 + pgvector (or SQLite local)"]
  API -->|"Real-time Push (overlay, detection:*)"| Web["React 18 + Vite + Tailwind (/client)"]
  API -->|"Notifier (WhatsApp / Email / SMS)"| WA["Meta WhatsApp Cloud API"]
```

## Data Flow

```mermaid
sequenceDiagram
  participant C as Client Camera / RTSP
  participant R as RecognitionService
  participant F as FaceProvider (ArcFace 512-d)
  participant V as Vector Store (pgvector/HNSW)
  participant W as WebSocket Clients

  C->>R: Binary/Base64 Frame (cameraId)
  alt Pipeline Busy
    R-->>C: Drop frame (backpressure, 0 queue)
  else Ready
    R->>F: embed(frame)
    F-->>R: [{bbox, embedding[512], quality, liveness}]
    R->>V: Nearest-neighbour cosine distance
    alt dist <= MATCH_THRESHOLD (Employee)
      R->>V: Check-in or Check-out (4h gap + cooldown)
      R-->>W: emit detection:employee + stats:update
    else dist <= MATCH_THRESHOLD (Candidate)
      R->>V: Update check_in_status -> waiting/checked_in
      R-->>W: emit detection:candidate + stats:update
    else dist > UNKNOWN_THRESHOLD
      R->>V: Cluster or insert unknown_detections
      R-->>W: emit detection:unknown + stats:update
    end
    R-->>W: emit overlay (bbox + label + confidence)
  end
```

## Folder Structure

- `service/` — Node.js TypeScript backend (HTTP/REST + WebSocket hub + RecognitionService + OpenAPI + Prometheus `/metrics` + `pgvector` & `node:sqlite` dual repository)
- `face-service/` — Python 3.11 FastAPI + InsightFace ArcFace (`buffalo_l`) microservice (`POST /embed`, `GET /health`)
- `client/` — React 18 + Vite + TypeScript + Tailwind CSS + TanStack Query frontend
- `docker-compose.yml` — Orchestrates `db` (`pgvector/pgvector:pg16`), `face-service`, `api`, and `web`
- `.env.example` — Complete environment configuration template

## Quick Start

### Option A: Full Stack with Docker Compose
```bash
cp .env.example .env
docker compose up --build -d
```
- Web Dashboard: `http://localhost:5173`
- API + Swagger Docs: `http://localhost:4000/api/docs`
- Prometheus Metrics: `http://localhost:4000/metrics`
- Python Face Service: `http://localhost:8000/health`

Demo credentials:
- **Admin**: `admin@buddy.ai` / `Admin@123`
- **Staff**: `staff@buddy.ai` / `Staff@123`

### Option B: Local Zero-Dependency Backend (Node.js 24+)
```bash
cd service
node src/db/seed.ts
node src/index.ts
```
And for the frontend (`client/`):
```bash
cd client
npm install
npm run dev
```

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4000` | Backend HTTP + WebSocket port |
| `DB_DRIVER` | `sqlite` | `postgres` (pgvector) or `sqlite` (local) |
| `DATABASE_URL` | `postgresql://...` | PostgreSQL connection string |
| `FACE_PROVIDER` | `local-node` | `insightface-http`, `local-node`, or `cloud-stub` |
| `FACE_SERVICE_URL` | `http://localhost:8000` | Python FastAPI InsightFace endpoint |
| `MATCH_THRESHOLD` | `0.38` | Max cosine distance for confident match |
| `UNKNOWN_THRESHOLD` | `0.52` | Above this distance = unknown cluster |
| `MIN_FACE_SIZE` | `48` | Minimum face bounding-box pixel size |
| `MIN_QUALITY` | `0.65` | Minimum quality score (`0..1`) |
| `ATTENDANCE_CHECKOUT_GAP_HOURS` | `4` | Hours before second match triggers check-out |
| `TRACKING_COOLDOWN_SECONDS` | `30` | Per-camera short-term dedup window |
| `STORAGE_PROVIDER` | `local` | `local` disk or `s3-stub` |
| `NOTIFIER_PROVIDER` | `whatsapp` | `whatsapp`, `smtp-stub`, or `sms-stub` |
| `UNKNOWN_RETENTION_DAYS` | `30` | Auto-purge TTL for unknown snapshots |
| `CANDIDATE_PURGE_HOURS_AFTER_INTERVIEW` | `24` | Auto-purge TTL for completed candidate vectors |

## Operational Guides

### Enrolling a Face
1. Navigate to **HR & Employees**.
2. Click **+ Add Employee** (or select an existing employee in the **Enroll / Re-Enroll Face Vector** panel).
3. Upload a front-facing portrait (`JPEG`, `PNG`, or `WEBP`). The API strips EXIF metadata, checks `MIN_QUALITY`, extracts the 512-d L2-normalized embedding, and invalidates the in-memory cache immediately.

### Connecting a Camera
- **Browser Webcam**: Open **Live Stream & Overlay**, select `CAM-01`, and click **Start Webcam** (captures downsized frames at 4 FPS over WebSocket).
- **RTSP / IP Camera**: Set `RTSP_CAMERAS=rtsp://user:pass@ip:554/stream` in `.env` so `RtspWorker` spawns `ffmpeg` frame sampling into `RecognitionService`.

### Tuning Thresholds
- Lower `MATCH_THRESHOLD` (e.g. `0.32`) for stricter false-positive rejection in high-security turnstiles.
- Widen `MATCH_THRESHOLD..UNKNOWN_THRESHOLD` (`0.38..0.52`) to route borderline lighting/pose matches into the **uncertain** band rather than auto-checking-in.

### Scaling Beyond 2 Cameras
- Run multiple stateless `face-service` GPU replicas behind a load balancer, keep `RecognitionService` per-camera backpressure enabled, and shard RTSP ingestion workers across edge nodes feeding pgvector HNSW (`m=16, ef_construction=64`).

## Security, Privacy & Compliance (UAE PDPL & GDPR Art. 9)
- **Raw Embedding Protection**: `face_embedding` vectors are never returned in any REST API response.
- **EXIF Stripping**: `LocalDiskStorageProvider` strips JPEG `APP1` (EXIF/XMP/GPS) and `APP13` segments before writing photos to disk.
- **Consent & Retention**: `consent_signed` timestamps are recorded on employees and candidates; `/api/privacy/purge` and scheduled sweeps purge expired unknown snapshots (`UNKNOWN_RETENTION_DAYS`) and completed candidate biometrics (`CANDIDATE_PURGE_HOURS_AFTER_INTERVIEW`).
- **Audit Logging**: All logins, enrollments, notifications, promotions, and retention purges are recorded in `audit_log`.
- **Anti-Spoofing**: `liveness_score` hook ships with RGB saturation/contrast heuristic and is structured for drop-in upgrade to `MiniFASNetV2` ONNX RGB+IR models.
