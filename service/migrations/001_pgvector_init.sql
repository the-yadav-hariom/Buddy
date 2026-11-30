-- ============================================================================
-- BUDDY Biometrics: PostgreSQL 15+ & pgvector Extension Schema Migration
-- Model: InsightFace ArcFace buffalo_l (512 float32 normalized embeddings)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users (JWT RBAC: admin, staff)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'staff')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Cameras
CREATE TABLE IF NOT EXISTS cameras (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  location VARCHAR(255) NOT NULL,
  stream_type VARCHAR(32) NOT NULL DEFAULT 'webcam' CHECK (stream_type IN ('webcam', 'rtsp', 'mjpeg', 'hls')),
  stream_url TEXT,
  fps_target INTEGER NOT NULL DEFAULT 5,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Employees
CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code VARCHAR(64) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(64) NOT NULL,
  department VARCHAR(128) NOT NULL,
  role_title VARCHAR(128) DEFAULT 'Staff Engineer',
  profile_photo_url TEXT,
  face_embedding vector(512),
  consent_signed BOOLEAN NOT NULL DEFAULT TRUE,
  consent_signed_at TIMESTAMPTZ DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employees_face_hnsw
  ON employees USING hnsw (face_embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
CREATE INDEX IF NOT EXISTS idx_employees_active ON employees (is_active);

-- 4. Attendance Logs
CREATE TABLE IF NOT EXISTS attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  check_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  check_out_at TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL CHECK (status IN ('checked_in', 'checked_out')),
  match_confidence REAL NOT NULL,
  cosine_distance REAL NOT NULL,
  snapshot_url TEXT,
  camera_id VARCHAR(64) REFERENCES cameras(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_checkin_at ON attendance_logs (check_in_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_employee_status ON attendance_logs (employee_id, status);

-- 5. Unknown Detections
CREATE TABLE IF NOT EXISTS unknown_detections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cluster_code VARCHAR(32) UNIQUE NOT NULL,
  snapshot_url TEXT NOT NULL,
  face_embedding vector(512) NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seen_count INTEGER NOT NULL DEFAULT 1,
  camera_id VARCHAR(64) REFERENCES cameras(id),
  review_status VARCHAR(24) NOT NULL DEFAULT 'new' CHECK (review_status IN ('new', 'reviewed', 'ignored', 'promoted')),
  promoted_to_type VARCHAR(24),
  promoted_to_id UUID,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_unknown_face_hnsw
  ON unknown_detections USING hnsw (face_embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
CREATE INDEX IF NOT EXISTS idx_unknown_status_last_seen ON unknown_detections (review_status, last_seen_at DESC);

-- 6. Candidates
CREATE TABLE IF NOT EXISTS candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_code VARCHAR(64) UNIQUE NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(64) NOT NULL,
  position_applied VARCHAR(255) NOT NULL,
  interview_time TIMESTAMPTZ NOT NULL,
  interview_room VARCHAR(128) DEFAULT 'Panel A // Room 302',
  profile_photo_url TEXT,
  resume_filename TEXT,
  resume_sha256 VARCHAR(128),
  face_embedding vector(512),
  check_in_status VARCHAR(24) NOT NULL DEFAULT 'registered'
    CHECK (check_in_status IN ('registered', 'notified', 'waiting', 'checked_in', 'no_show', 'completed')),
  check_in_at TIMESTAMPTZ,
  access_token_hash VARCHAR(128) UNIQUE,
  access_token_code VARCHAR(32),
  access_token_expires_at TIMESTAMPTZ,
  notification_sent_at TIMESTAMPTZ,
  consent_signed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_face_hnsw
  ON candidates USING hnsw (face_embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
CREATE INDEX IF NOT EXISTS idx_candidates_status_time ON candidates (check_in_status, interview_time);

-- 7. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  channel VARCHAR(24) NOT NULL CHECK (channel IN ('whatsapp', 'email', 'sms')),
  template VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
  provider_message_id VARCHAR(255),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_candidate ON notifications (candidate_id, sent_at DESC);

-- 8. Audit Log
CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_id VARCHAR(128) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  action VARCHAR(64) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_log (created_at DESC);

-- 9. 4-Step Interview Confirmation & Auto-Generated Offer Letters
CREATE TABLE IF NOT EXISTS candidate_confirmations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  step1_confirmed_at TIMESTAMPTZ,
  step1_confirmed_by VARCHAR(255),
  step1_notes TEXT,
  step2_confirmed_at TIMESTAMPTZ,
  step2_confirmed_by VARCHAR(255),
  step2_notes TEXT,
  step3_confirmed_at TIMESTAMPTZ,
  step3_confirmed_by VARCHAR(255),
  step3_notes TEXT,
  step4_confirmed_at TIMESTAMPTZ,
  step4_confirmed_by VARCHAR(255),
  step4_notes TEXT,
  department VARCHAR(128) NOT NULL DEFAULT 'Engineering',
  annual_ctc VARCHAR(128) NOT NULL DEFAULT 'INR 12,00,000 per annum',
  joining_date VARCHAR(32) NOT NULL DEFAULT '',
  work_location VARCHAR(128) NOT NULL DEFAULT 'Hybrid // HQ',
  reporting_manager VARCHAR(128) NOT NULL DEFAULT 'Engineering Director',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS offer_letters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_code VARCHAR(64) UNIQUE NOT NULL,
  candidate_id UUID UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  candidate_code VARCHAR(64) NOT NULL,
  candidate_name VARCHAR(255) NOT NULL,
  candidate_email VARCHAR(255) NOT NULL,
  role_title VARCHAR(255) NOT NULL,
  department VARCHAR(128) NOT NULL,
  annual_ctc VARCHAR(128) NOT NULL,
  joining_date VARCHAR(32) NOT NULL,
  work_location VARCHAR(128) NOT NULL,
  reporting_manager VARCHAR(128) NOT NULL,
  issued_by VARCHAR(255) NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  letter_text TEXT NOT NULL,
  verification_sha256 VARCHAR(128) NOT NULL
);
