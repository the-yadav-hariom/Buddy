import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { cosineDistance } from '../utils/vectorMath.ts';
import { buildOfferLetterRecord, defaultJoiningDateIso } from '../utils/offerLetter.ts';
import type {
  AttendanceLogRecord,
  AuditLogRecord,
  BiometricRepository,
  CameraRecord,
  CandidateCheckInStatus,
  CandidateConfirmationRecord,
  CandidateRecord,
  CandidateWorkflowEntry,
  EmbeddingCandidateEntry,
  EmployeeRecord,
  NotificationRecord,
  OfferLetterRecord,
  StatsTodaySummary,
  UnknownDetectionRecord,
  UnknownReviewStatus,
  UserRecord,
} from './types.ts';

function stripEmbedding<T extends object>(row: T): T {
  const copy = { ...row };
  delete (copy as Record<string, unknown>).face_embedding;
  return copy;
}

export class SqliteBiometricRepository implements BiometricRepository {
  private readonly dbPath: string;
  private db!: DatabaseSync;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  async init(): Promise<void> {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cameras (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        location TEXT NOT NULL,
        stream_type TEXT NOT NULL DEFAULT 'webcam',
        stream_url TEXT,
        fps_target INTEGER NOT NULL DEFAULT 5,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        employee_code TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        department TEXT NOT NULL,
        role_title TEXT NOT NULL DEFAULT 'Staff Engineer',
        profile_photo_url TEXT,
        face_embedding_json TEXT,
        consent_signed INTEGER NOT NULL DEFAULT 1,
        consent_signed_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS attendance_logs (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        check_in_at TEXT NOT NULL,
        check_out_at TEXT,
        status TEXT NOT NULL,
        match_confidence REAL NOT NULL,
        cosine_distance REAL NOT NULL,
        snapshot_url TEXT,
        camera_id TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_sqlite_attendance_date ON attendance_logs(check_in_at);

      CREATE TABLE IF NOT EXISTS unknown_detections (
        id TEXT PRIMARY KEY,
        cluster_code TEXT UNIQUE NOT NULL,
        snapshot_url TEXT NOT NULL,
        face_embedding_json TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        seen_count INTEGER NOT NULL DEFAULT 1,
        camera_id TEXT,
        review_status TEXT NOT NULL DEFAULT 'new',
        promoted_to_type TEXT,
        promoted_to_id TEXT,
        expires_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candidates (
        id TEXT PRIMARY KEY,
        candidate_code TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        position_applied TEXT NOT NULL,
        interview_time TEXT NOT NULL,
        interview_room TEXT NOT NULL DEFAULT 'Panel A // Room 302',
        profile_photo_url TEXT,
        resume_filename TEXT,
        resume_sha256 TEXT,
        face_embedding_json TEXT,
        check_in_status TEXT NOT NULL DEFAULT 'registered',
        check_in_at TEXT,
        access_token_hash TEXT UNIQUE,
        access_token_code TEXT,
        access_token_expires_at TEXT,
        notification_sent_at TEXT,
        consent_signed INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
        channel TEXT NOT NULL,
        template TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        provider_message_id TEXT,
        sent_at TEXT NOT NULL,
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS candidate_confirmations (
        id TEXT PRIMARY KEY,
        candidate_id TEXT UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
        step1_confirmed_at TEXT,
        step1_confirmed_by TEXT,
        step1_notes TEXT,
        step2_confirmed_at TEXT,
        step2_confirmed_by TEXT,
        step2_notes TEXT,
        step3_confirmed_at TEXT,
        step3_confirmed_by TEXT,
        step3_notes TEXT,
        step4_confirmed_at TEXT,
        step4_confirmed_by TEXT,
        step4_notes TEXT,
        department TEXT NOT NULL DEFAULT 'Engineering',
        annual_ctc TEXT NOT NULL DEFAULT 'INR 12,00,000 per annum',
        joining_date TEXT NOT NULL DEFAULT '',
        work_location TEXT NOT NULL DEFAULT 'Hybrid // HQ',
        reporting_manager TEXT NOT NULL DEFAULT 'Engineering Director',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS offer_letters (
        id TEXT PRIMARY KEY,
        offer_code TEXT UNIQUE NOT NULL,
        candidate_id TEXT UNIQUE NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
        candidate_code TEXT NOT NULL,
        candidate_name TEXT NOT NULL,
        candidate_email TEXT NOT NULL,
        role_title TEXT NOT NULL,
        department TEXT NOT NULL,
        annual_ctc TEXT NOT NULL,
        joining_date TEXT NOT NULL,
        work_location TEXT NOT NULL,
        reporting_manager TEXT NOT NULL,
        issued_by TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        letter_text TEXT NOT NULL,
        verification_sha256 TEXT NOT NULL
      );
    `);

    const cols = this.db.prepare("PRAGMA table_info('candidates')").all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has('resume_filename')) {
      this.db.exec('ALTER TABLE candidates ADD COLUMN resume_filename TEXT;');
    }
    if (!colNames.has('resume_sha256')) {
      this.db.exec('ALTER TABLE candidates ADD COLUMN resume_sha256 TEXT;');
    }
  }

  async close(): Promise<void> {
    this.db?.close();
  }

  private mapEmployee(row: Record<string, unknown>): EmployeeRecord {
    return stripEmbedding({
      id: String(row.id),
      employee_code: String(row.employee_code),
      full_name: String(row.full_name),
      email: String(row.email),
      phone: String(row.phone),
      department: String(row.department),
      role_title: String(row.role_title),
      profile_photo_url: row.profile_photo_url ? String(row.profile_photo_url) : null,
      has_embedding: Boolean(row.face_embedding_json),
      consent_signed: Boolean(row.consent_signed),
      consent_signed_at: row.consent_signed_at ? String(row.consent_signed_at) : null,
      is_active: Boolean(row.is_active),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    });
  }

  private mapCandidate(row: Record<string, unknown>): CandidateRecord {
    return stripEmbedding({
      id: String(row.id),
      candidate_code: String(row.candidate_code),
      full_name: String(row.full_name),
      email: String(row.email),
      phone: String(row.phone),
      position_applied: String(row.position_applied),
      interview_time: String(row.interview_time),
      interview_room: String(row.interview_room),
      profile_photo_url: row.profile_photo_url ? String(row.profile_photo_url) : null,
      resume_filename: row.resume_filename ? String(row.resume_filename) : null,
      resume_sha256: row.resume_sha256 ? String(row.resume_sha256) : null,
      has_embedding: Boolean(row.face_embedding_json),
      check_in_status: String(row.check_in_status) as CandidateCheckInStatus,
      check_in_at: row.check_in_at ? String(row.check_in_at) : null,
      access_token_code: row.access_token_code ? String(row.access_token_code) : null,
      access_token_expires_at: row.access_token_expires_at ? String(row.access_token_expires_at) : null,
      notification_sent_at: row.notification_sent_at ? String(row.notification_sent_at) : null,
      last_notification_summary: row.last_notification_summary ? String(row.last_notification_summary) : null,
      last_notification_status: row.last_notification_status ? String(row.last_notification_status) : null,
      consent_signed: Boolean(row.consent_signed),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    });
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const row = this.db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      full_name: String(row.full_name),
      password_hash: String(row.password_hash),
      role: String(row.role) as 'admin' | 'staff',
      is_active: Boolean(row.is_active),
      created_at: String(row.created_at),
    };
  }

  async createUser(input: Omit<UserRecord, 'id' | 'created_at'>): Promise<UserRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO users (id, email, full_name, password_hash, role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.email, input.full_name, input.password_hash, input.role, input.is_active ? 1 : 0, now);
    return { ...input, id, created_at: now };
  }

  async listCameras(): Promise<CameraRecord[]> {
    const rows = this.db.prepare('SELECT * FROM cameras ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      location: String(r.location),
      stream_type: String(r.stream_type) as CameraRecord['stream_type'],
      stream_url: r.stream_url ? String(r.stream_url) : null,
      fps_target: Number(r.fps_target),
      is_active: Boolean(r.is_active),
      created_at: String(r.created_at),
    }));
  }

  async upsertCamera(input: Omit<CameraRecord, 'created_at'>): Promise<CameraRecord> {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO cameras (id, name, location, stream_type, stream_url, fps_target, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, location=excluded.location, stream_type=excluded.stream_type,
         stream_url=excluded.stream_url, fps_target=excluded.fps_target, is_active=excluded.is_active`
      )
      .run(input.id, input.name, input.location, input.stream_type, input.stream_url, input.fps_target, input.is_active ? 1 : 0, now);
    const row = this.db.prepare('SELECT * FROM cameras WHERE id = ?').get(input.id) as Record<string, unknown>;
    return {
      id: String(row.id),
      name: String(row.name),
      location: String(row.location),
      stream_type: String(row.stream_type) as CameraRecord['stream_type'],
      stream_url: row.stream_url ? String(row.stream_url) : null,
      fps_target: Number(row.fps_target),
      is_active: Boolean(row.is_active),
      created_at: String(row.created_at),
    };
  }

  async listEmployees(params?: { search?: string; department?: string; activeOnly?: boolean }): Promise<EmployeeRecord[]> {
    const rows = this.db.prepare('SELECT * FROM employees ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    let items = rows.map((r) => this.mapEmployee(r));
    if (params?.activeOnly) items = items.filter((e) => e.is_active);
    if (params?.department && params.department !== 'all') {
      items = items.filter((e) => e.department.toLowerCase().includes(params.department!.toLowerCase()));
    }
    if (params?.search) {
      const q = params.search.toLowerCase();
      items = items.filter((e) =>
        [e.employee_code, e.full_name, e.email, e.department, e.role_title].join(' ').toLowerCase().includes(q)
      );
    }
    return items;
  }

  async getEmployeeById(id: string): Promise<EmployeeRecord | null> {
    const row = this.db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapEmployee(row) : null;
  }

  async createEmployee(input: {
    employee_code: string;
    full_name: string;
    email: string;
    phone: string;
    department: string;
    role_title?: string;
    profile_photo_url?: string | null;
    consent_signed?: boolean;
  }): Promise<EmployeeRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO employees (id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, consent_signed, consent_signed_at, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.employee_code,
        input.full_name,
        input.email,
        input.phone,
        input.department,
        input.role_title ?? 'Staff Engineer',
        input.profile_photo_url ?? null,
        input.consent_signed === false ? 0 : 1,
        now,
        now,
        now
      );
    return (await this.getEmployeeById(id))!;
  }

  async updateEmployee(
    id: string,
    patch: Partial<{ full_name: string; email: string; phone: string; department: string; role_title: string; is_active: boolean }>
  ): Promise<EmployeeRecord | null> {
    const existing = await this.getEmployeeById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE employees SET full_name = ?, email = ?, phone = ?, department = ?, role_title = ?, is_active = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        patch.full_name ?? existing.full_name,
        patch.email ?? existing.email,
        patch.phone ?? existing.phone,
        patch.department ?? existing.department,
        patch.role_title ?? existing.role_title,
        patch.is_active === undefined ? (existing.is_active ? 1 : 0) : patch.is_active ? 1 : 0,
        now,
        id
      );
    return this.getEmployeeById(id);
  }

  async deleteEmployee(id: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  async saveEmployeeEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<EmployeeRecord | null> {
    const existing = await this.getEmployeeById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE employees SET face_embedding_json = ?, profile_photo_url = COALESCE(?, profile_photo_url), updated_at = ? WHERE id = ?')
      .run(JSON.stringify(embedding), photoUrl, now, id);
    return this.getEmployeeById(id);
  }

  async listAttendance(params?: { date?: string; employeeId?: string }): Promise<AttendanceLogRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT a.*, e.employee_code, e.full_name AS employee_name, e.department, e.role_title, e.profile_photo_url
         FROM attendance_logs a
         JOIN employees e ON e.id = a.employee_id
         ORDER BY a.check_in_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    let items: AttendanceLogRecord[] = rows.map((r) => ({
      id: String(r.id),
      employee_id: String(r.employee_id),
      employee_code: String(r.employee_code),
      employee_name: String(r.employee_name),
      department: String(r.department),
      role_title: String(r.role_title),
      profile_photo_url: r.profile_photo_url ? String(r.profile_photo_url) : null,
      check_in_at: String(r.check_in_at),
      check_out_at: r.check_out_at ? String(r.check_out_at) : null,
      status: String(r.status) as AttendanceLogRecord['status'],
      match_confidence: Number(r.match_confidence),
      cosine_distance: Number(r.cosine_distance),
      snapshot_url: r.snapshot_url ? String(r.snapshot_url) : null,
      camera_id: r.camera_id ? String(r.camera_id) : null,
    }));

    if (params?.date) {
      items = items.filter((i) => i.check_in_at.startsWith(params.date!));
    }
    if (params?.employeeId) {
      items = items.filter((i) => i.employee_id === params.employeeId);
    }
    return items;
  }

  async getLatestAttendanceForEmployee(employeeId: string): Promise<AttendanceLogRecord | null> {
    const row = this.db
      .prepare('SELECT * FROM attendance_logs WHERE employee_id = ? ORDER BY check_in_at DESC LIMIT 1')
      .get(employeeId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      employee_id: String(row.employee_id),
      check_in_at: String(row.check_in_at),
      check_out_at: row.check_out_at ? String(row.check_out_at) : null,
      status: String(row.status) as AttendanceLogRecord['status'],
      match_confidence: Number(row.match_confidence),
      cosine_distance: Number(row.cosine_distance),
      snapshot_url: row.snapshot_url ? String(row.snapshot_url) : null,
      camera_id: row.camera_id ? String(row.camera_id) : null,
    };
  }

  async createAttendanceCheckIn(input: {
    employee_id: string;
    match_confidence: number;
    cosine_distance: number;
    snapshot_url: string | null;
    camera_id: string | null;
  }): Promise<AttendanceLogRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO attendance_logs (id, employee_id, check_in_at, status, match_confidence, cosine_distance, snapshot_url, camera_id)
         VALUES (?, ?, ?, 'checked_in', ?, ?, ?, ?)`
      )
      .run(id, input.employee_id, now, input.match_confidence, input.cosine_distance, input.snapshot_url, input.camera_id);
    const list = await this.listAttendance({ employeeId: input.employee_id });
    return list[0];
  }

  async updateAttendanceCheckOut(logId: string, confidence: number, cosineDist: number): Promise<AttendanceLogRecord | null> {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE attendance_logs SET check_out_at = ?, status = 'checked_out', match_confidence = ?, cosine_distance = ? WHERE id = ?")
      .run(now, confidence, cosineDist, logId);
    const row = this.db
      .prepare(
        `SELECT a.*, e.employee_code, e.full_name AS employee_name, e.department, e.role_title, e.profile_photo_url
         FROM attendance_logs a JOIN employees e ON e.id = a.employee_id WHERE a.id = ?`
      )
      .get(logId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      employee_id: String(row.employee_id),
      employee_code: String(row.employee_code),
      employee_name: String(row.employee_name),
      department: String(row.department),
      role_title: String(row.role_title),
      profile_photo_url: row.profile_photo_url ? String(row.profile_photo_url) : null,
      check_in_at: String(row.check_in_at),
      check_out_at: row.check_out_at ? String(row.check_out_at) : null,
      status: String(row.status) as AttendanceLogRecord['status'],
      match_confidence: Number(row.match_confidence),
      cosine_distance: Number(row.cosine_distance),
      snapshot_url: row.snapshot_url ? String(row.snapshot_url) : null,
      camera_id: row.camera_id ? String(row.camera_id) : null,
    };
  }

  async listCandidates(params?: {
    search?: string;
    status?: string;
    date?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: CandidateRecord[]; total: number }> {
    const rows = this.db
      .prepare(
        `SELECT c.*,
          (SELECT n.template FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_summary,
          (SELECT n.status FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_status
         FROM candidates c ORDER BY c.interview_time ASC`
      )
      .all() as Array<Record<string, unknown>>;

    let items = rows.map((r) => this.mapCandidate(r));
    if (params?.status && params.status !== 'all') {
      items = items.filter((c) => c.check_in_status === params.status);
    }
    if (params?.date) {
      items = items.filter((c) => c.interview_time.startsWith(params.date!));
    }
    if (params?.search) {
      const q = params.search.toLowerCase();
      items = items.filter((c) =>
        [c.candidate_code, c.full_name, c.position_applied, c.interview_room, c.access_token_code ?? '', c.phone]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    const total = items.length;
    const page = Math.max(1, params?.page ?? 1);
    const limit = Math.max(1, Math.min(100, params?.limit ?? 20));
    return {
      items: items.slice((page - 1) * limit, page * limit),
      total,
    };
  }

  async getCandidateById(id: string): Promise<CandidateRecord | null> {
    const row = this.db
      .prepare(
        `SELECT c.*,
          (SELECT n.template FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_summary,
          (SELECT n.status FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_status
         FROM candidates c WHERE c.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCandidate(row) : null;
  }

  async createCandidate(input: {
    candidate_code?: string;
    full_name: string;
    email: string;
    phone: string;
    position_applied: string;
    interview_time: string;
    interview_room?: string;
    profile_photo_url?: string | null;
    resume_filename?: string | null;
    resume_sha256?: string | null;
    consent_signed?: boolean;
  }): Promise<CandidateRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const candidateCode = input.candidate_code ?? `CAND-${Math.floor(1000 + Math.random() * 9000)}`;
    const tokenCode = `#TK-${Math.floor(1000 + Math.random() * 9000)}`;
    const tokenHash = crypto.createHash('sha256').update(`${id}:${tokenCode}`).digest('hex');
    const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO candidates (
          id, candidate_code, full_name, email, phone, position_applied, interview_time, interview_room,
          profile_photo_url, resume_filename, resume_sha256, check_in_status, access_token_hash, access_token_code, access_token_expires_at,
          consent_signed, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'registered', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        candidateCode,
        input.full_name,
        input.email,
        input.phone,
        input.position_applied,
        input.interview_time,
        input.interview_room ?? 'Panel A // Room 302',
        input.profile_photo_url ?? null,
        input.resume_filename ?? null,
        input.resume_sha256 ?? null,
        tokenHash,
        tokenCode,
        expiresAt,
        input.consent_signed === false ? 0 : 1,
        now,
        now
      );

    return (await this.getCandidateById(id))!;
  }

  async getCandidateEmbeddingById(id: string): Promise<number[] | null> {
    const row = this.db.prepare('SELECT face_embedding_json FROM candidates WHERE id = ?').get(id) as
      | { face_embedding_json?: string | null }
      | undefined;
    if (!row?.face_embedding_json) return null;
    return JSON.parse(row.face_embedding_json) as number[];
  }

  async updateCandidate(
    id: string,
    patch: Partial<{
      full_name: string;
      email: string;
      phone: string;
      position_applied: string;
      interview_time: string;
      interview_room: string;
      check_in_status: CandidateCheckInStatus;
      check_in_at: string | null;
      access_token_hash: string | null;
      access_token_code: string | null;
      access_token_expires_at: string | null;
      notification_sent_at: string | null;
    }>
  ): Promise<CandidateRecord | null> {
    const existing = await this.getCandidateById(id);
    if (!existing) return null;
    const now = new Date().toISOString();

    const rawRow = this.db.prepare('SELECT access_token_hash FROM candidates WHERE id = ?').get(id) as Record<string, unknown>;
    this.db
      .prepare(
        `UPDATE candidates SET
          full_name = ?, email = ?, phone = ?, position_applied = ?, interview_time = ?, interview_room = ?,
          check_in_status = ?, check_in_at = ?, access_token_hash = ?, access_token_code = ?,
          access_token_expires_at = ?, notification_sent_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.full_name ?? existing.full_name,
        patch.email ?? existing.email,
        patch.phone ?? existing.phone,
        patch.position_applied ?? existing.position_applied,
        patch.interview_time ?? existing.interview_time,
        patch.interview_room ?? existing.interview_room,
        patch.check_in_status ?? existing.check_in_status,
        patch.check_in_at !== undefined ? patch.check_in_at : existing.check_in_at,
        patch.access_token_hash !== undefined ? patch.access_token_hash : (rawRow.access_token_hash as string | null),
        patch.access_token_code !== undefined ? patch.access_token_code : existing.access_token_code,
        patch.access_token_expires_at !== undefined ? patch.access_token_expires_at : existing.access_token_expires_at,
        patch.notification_sent_at !== undefined ? patch.notification_sent_at : existing.notification_sent_at,
        now,
        id
      );

    return this.getCandidateById(id);
  }

  async deleteCandidate(id: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM candidates WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  async saveCandidateEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<CandidateRecord | null> {
    const existing = await this.getCandidateById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE candidates SET face_embedding_json = ?, profile_photo_url = COALESCE(?, profile_photo_url), updated_at = ? WHERE id = ?')
      .run(JSON.stringify(embedding), photoUrl, now, id);
    return this.getCandidateById(id);
  }

  async createNotification(input: Omit<NotificationRecord, 'id' | 'sent_at'>): Promise<NotificationRecord> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO notifications (id, candidate_id, channel, template, payload_json, status, provider_message_id, sent_at, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.candidate_id, input.channel, input.template, JSON.stringify(input.payload), input.status, input.provider_message_id, now, input.error);

    return {
      ...input,
      id,
      sent_at: now,
    };
  }

  async listNotifications(candidateId?: string): Promise<NotificationRecord[]> {
    const rows = (
      candidateId
        ? this.db.prepare('SELECT * FROM notifications WHERE candidate_id = ? ORDER BY sent_at DESC').all(candidateId)
        : this.db.prepare('SELECT * FROM notifications ORDER BY sent_at DESC LIMIT 50').all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      candidate_id: String(r.candidate_id),
      channel: String(r.channel) as NotificationRecord['channel'],
      template: String(r.template),
      payload: JSON.parse(String(r.payload_json || '{}')) as Record<string, unknown>,
      status: String(r.status) as NotificationRecord['status'],
      provider_message_id: r.provider_message_id ? String(r.provider_message_id) : null,
      sent_at: String(r.sent_at),
      error: r.error ? String(r.error) : null,
    }));
  }

  async listUnknownDetections(status?: string): Promise<UnknownDetectionRecord[]> {
    const rows = (
      status && status !== 'all'
        ? this.db.prepare('SELECT * FROM unknown_detections WHERE review_status = ? ORDER BY last_seen_at DESC').all(status)
        : this.db.prepare('SELECT * FROM unknown_detections ORDER BY last_seen_at DESC').all()
    ) as Array<Record<string, unknown>>;

    return rows.map((r) =>
      stripEmbedding({
        id: String(r.id),
        cluster_code: String(r.cluster_code),
        snapshot_url: String(r.snapshot_url),
        first_seen_at: String(r.first_seen_at),
        last_seen_at: String(r.last_seen_at),
        seen_count: Number(r.seen_count),
        camera_id: r.camera_id ? String(r.camera_id) : null,
        review_status: String(r.review_status) as UnknownReviewStatus,
        promoted_to_type: r.promoted_to_type ? (String(r.promoted_to_type) as 'employee' | 'candidate') : null,
        promoted_to_id: r.promoted_to_id ? String(r.promoted_to_id) : null,
        expires_at: String(r.expires_at),
      })
    );
  }

  async getUnknownDetectionById(id: string): Promise<UnknownDetectionRecord | null> {
    const row = this.db.prepare('SELECT * FROM unknown_detections WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      cluster_code: String(row.cluster_code),
      snapshot_url: String(row.snapshot_url),
      face_embedding: JSON.parse(String(row.face_embedding_json)) as number[],
      first_seen_at: String(row.first_seen_at),
      last_seen_at: String(row.last_seen_at),
      seen_count: Number(row.seen_count),
      camera_id: row.camera_id ? String(row.camera_id) : null,
      review_status: String(row.review_status) as UnknownReviewStatus,
      promoted_to_type: row.promoted_to_type ? (String(row.promoted_to_type) as 'employee' | 'candidate') : null,
      promoted_to_id: row.promoted_to_id ? String(row.promoted_to_id) : null,
      expires_at: String(row.expires_at),
    };
  }

  async createOrClusterUnknown(input: {
    embedding: number[];
    snapshot_url: string;
    camera_id: string | null;
    clusterThreshold: number;
    retentionDays: number;
  }): Promise<{ record: UnknownDetectionRecord; isNewCluster: boolean }> {
    const existingRows = this.db
      .prepare("SELECT * FROM unknown_detections WHERE review_status IN ('new', 'reviewed')")
      .all() as Array<Record<string, unknown>>;

    let bestRow: Record<string, unknown> | null = null;
    let bestDist = Infinity;

    for (const row of existingRows) {
      const vec = JSON.parse(String(row.face_embedding_json)) as number[];
      const dist = cosineDistance(input.embedding, vec);
      if (dist <= input.clusterThreshold && dist < bestDist) {
        bestDist = dist;
        bestRow = row;
      }
    }

    const now = new Date().toISOString();
    if (bestRow) {
      const id = String(bestRow.id);
      this.db
        .prepare('UPDATE unknown_detections SET last_seen_at = ?, seen_count = seen_count + 1, camera_id = COALESCE(?, camera_id) WHERE id = ?')
        .run(now, input.camera_id, id);
      const updated = (await this.getUnknownDetectionById(id))!;
      return { record: stripEmbedding(updated), isNewCluster: false };
    }

    const id = crypto.randomUUID();
    const clusterCode = `#U-${Math.floor(100 + Math.random() * 900)}`;
    const expiresAt = new Date(Date.now() + input.retentionDays * 86400 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO unknown_detections (id, cluster_code, snapshot_url, face_embedding_json, first_seen_at, last_seen_at, seen_count, camera_id, review_status, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'new', ?)`
      )
      .run(id, clusterCode, input.snapshot_url, JSON.stringify(input.embedding), now, now, input.camera_id, expiresAt);

    const created = (await this.getUnknownDetectionById(id))!;
    return { record: stripEmbedding(created), isNewCluster: true };
  }

  async updateUnknownStatus(
    id: string,
    status: UnknownReviewStatus,
    promotedTo?: { type: 'employee' | 'candidate'; id: string }
  ): Promise<UnknownDetectionRecord | null> {
    const existing = await this.getUnknownDetectionById(id);
    if (!existing) return null;
    this.db
      .prepare('UPDATE unknown_detections SET review_status = ?, promoted_to_type = ?, promoted_to_id = ? WHERE id = ?')
      .run(status, promotedTo?.type ?? null, promotedTo?.id ?? null, id);
    const updated = (await this.getUnknownDetectionById(id))!;
    return stripEmbedding(updated);
  }

  async deleteUnknownDetection(id: string): Promise<boolean> {
    const res = this.db.prepare('DELETE FROM unknown_detections WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  async getAllActiveEmbeddings(): Promise<EmbeddingCandidateEntry[]> {
    const empRows = this.db
      .prepare('SELECT id, employee_code, full_name, department, face_embedding_json FROM employees WHERE is_active = 1 AND face_embedding_json IS NOT NULL')
      .all() as Array<Record<string, unknown>>;

    const candRows = this.db
      .prepare(
        "SELECT id, candidate_code, full_name, position_applied, face_embedding_json FROM candidates WHERE check_in_status IN ('registered', 'notified', 'waiting', 'checked_in') AND face_embedding_json IS NOT NULL"
      )
      .all() as Array<Record<string, unknown>>;

    const entries: EmbeddingCandidateEntry[] = [];
    for (const r of empRows) {
      entries.push({
        subjectType: 'employee',
        id: String(r.id),
        code: String(r.employee_code),
        fullName: String(r.full_name),
        departmentOrPosition: String(r.department),
        embedding: JSON.parse(String(r.face_embedding_json)) as number[],
      });
    }
    for (const r of candRows) {
      entries.push({
        subjectType: 'candidate',
        id: String(r.id),
        code: String(r.candidate_code),
        fullName: String(r.full_name),
        departmentOrPosition: String(r.position_applied),
        embedding: JSON.parse(String(r.face_embedding_json)) as number[],
      });
    }
    return entries;
  }

  async getStatsToday(): Promise<StatsTodaySummary> {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const employeesTotal = Number((this.db.prepare('SELECT COUNT(*) AS cnt FROM employees WHERE is_active = 1').get() as { cnt: number }).cnt);
    const presentRows = this.db
      .prepare("SELECT COUNT(DISTINCT employee_id) AS cnt FROM attendance_logs WHERE status = 'checked_in' AND check_in_at LIKE ?")
      .get(`${todayPrefix}%`) as { cnt: number };

    const unknownNew = Number(
      (this.db.prepare("SELECT COUNT(*) AS cnt FROM unknown_detections WHERE review_status = 'new'").get() as { cnt: number }).cnt
    );
    const unknownAll = Number((this.db.prepare('SELECT COUNT(*) AS cnt FROM unknown_detections').get() as { cnt: number }).cnt);

    const candWaiting = Number(
      (this.db.prepare("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'waiting'").get() as { cnt: number }).cnt
    );
    const candCheckedIn = Number(
      (this.db.prepare("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'checked_in'").get() as { cnt: number }).cnt
    );
    const candNotified = Number(
      (this.db.prepare("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'notified'").get() as { cnt: number }).cnt
    );
    const candTotal = Number((this.db.prepare('SELECT COUNT(*) AS cnt FROM candidates').get() as { cnt: number }).cnt);
    const activeCameras = Number((this.db.prepare('SELECT COUNT(*) AS cnt FROM cameras WHERE is_active = 1').get() as { cnt: number }).cnt);

    return {
      date: todayPrefix,
      employeesPresentToday: Number(presentRows.cnt),
      employeesTotal,
      unknownDetectionsToday: unknownNew,
      unknownDetectionsTotal: unknownAll,
      candidatesWaiting: candWaiting,
      candidatesCheckedIn: candCheckedIn,
      candidatesNotified: candNotified,
      candidatesTotal: candTotal,
      activeCameras,
    };
  }

  async purgeExpiredBiometrics(candidatePurgeHours: number): Promise<{ unknownPurged: number; candidateVectorsPurged: number }> {
    const now = new Date().toISOString();
    const uRes = this.db.prepare('DELETE FROM unknown_detections WHERE expires_at < ?').run(now);
    const cutoff = new Date(Date.now() - candidatePurgeHours * 3600 * 1000).toISOString();
    const cRes = this.db
      .prepare(
        "UPDATE candidates SET face_embedding_json = NULL, profile_photo_url = NULL WHERE check_in_status = 'completed' AND updated_at < ? AND face_embedding_json IS NOT NULL"
      )
      .run(cutoff);
    return {
      unknownPurged: Number(uRes.changes),
      candidateVectorsPurged: Number(cRes.changes),
    };
  }

  async writeAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<void> {
    this.db
      .prepare(
        'INSERT INTO audit_log (actor_id, actor_role, action, resource_type, resource_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        entry.actor_id,
        entry.actor_role,
        entry.action,
        entry.resource_type,
        entry.resource_id,
        JSON.stringify(entry.metadata ?? {}),
        new Date().toISOString()
      );
  }

  async listAuditLogs(limit: number = 50): Promise<AuditLogRecord[]> {
    const rows = this.db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      actor_id: String(r.actor_id),
      actor_role: String(r.actor_role),
      action: String(r.action),
      resource_type: String(r.resource_type),
      resource_id: String(r.resource_id),
      metadata: JSON.parse(String(r.metadata_json || '{}')) as Record<string, unknown>,
      created_at: String(r.created_at),
    }));
  }

  private emptyConfirmation(candidateId: string): CandidateConfirmationRecord {
    return {
      id: candidateId,
      candidate_id: candidateId,
      step1_confirmed_at: null,
      step1_confirmed_by: null,
      step1_notes: null,
      step2_confirmed_at: null,
      step2_confirmed_by: null,
      step2_notes: null,
      step3_confirmed_at: null,
      step3_confirmed_by: null,
      step3_notes: null,
      step4_confirmed_at: null,
      step4_confirmed_by: null,
      step4_notes: null,
      department: 'Engineering',
      annual_ctc: 'INR 12,00,000 per annum',
      joining_date: defaultJoiningDateIso(),
      work_location: 'Hybrid // HQ',
      reporting_manager: 'Engineering Director',
      updated_at: new Date().toISOString(),
    };
  }

  private mapConfirmation(row: Record<string, unknown>): CandidateConfirmationRecord {
    return {
      id: String(row.id),
      candidate_id: String(row.candidate_id),
      step1_confirmed_at: row.step1_confirmed_at ? String(row.step1_confirmed_at) : null,
      step1_confirmed_by: row.step1_confirmed_by ? String(row.step1_confirmed_by) : null,
      step1_notes: row.step1_notes ? String(row.step1_notes) : null,
      step2_confirmed_at: row.step2_confirmed_at ? String(row.step2_confirmed_at) : null,
      step2_confirmed_by: row.step2_confirmed_by ? String(row.step2_confirmed_by) : null,
      step2_notes: row.step2_notes ? String(row.step2_notes) : null,
      step3_confirmed_at: row.step3_confirmed_at ? String(row.step3_confirmed_at) : null,
      step3_confirmed_by: row.step3_confirmed_by ? String(row.step3_confirmed_by) : null,
      step3_notes: row.step3_notes ? String(row.step3_notes) : null,
      step4_confirmed_at: row.step4_confirmed_at ? String(row.step4_confirmed_at) : null,
      step4_confirmed_by: row.step4_confirmed_by ? String(row.step4_confirmed_by) : null,
      step4_notes: row.step4_notes ? String(row.step4_notes) : null,
      department: String(row.department ?? 'Engineering'),
      annual_ctc: String(row.annual_ctc ?? 'INR 12,00,000 per annum'),
      joining_date: String(row.joining_date || defaultJoiningDateIso()),
      work_location: String(row.work_location ?? 'Hybrid // HQ'),
      reporting_manager: String(row.reporting_manager ?? 'Engineering Director'),
      updated_at: String(row.updated_at),
    };
  }

  private mapOfferLetter(row: Record<string, unknown>): OfferLetterRecord {
    return {
      id: String(row.id),
      offer_code: String(row.offer_code),
      candidate_id: String(row.candidate_id),
      candidate_code: String(row.candidate_code),
      candidate_name: String(row.candidate_name),
      candidate_email: String(row.candidate_email),
      role_title: String(row.role_title),
      department: String(row.department),
      annual_ctc: String(row.annual_ctc),
      joining_date: String(row.joining_date),
      work_location: String(row.work_location),
      reporting_manager: String(row.reporting_manager),
      issued_by: String(row.issued_by),
      issued_at: String(row.issued_at),
      letter_text: String(row.letter_text),
      verification_sha256: String(row.verification_sha256),
    };
  }

  async listCandidateWorkflows(): Promise<CandidateWorkflowEntry[]> {
    const { items: candidates } = await this.listCandidates({ limit: 100 });
    const confRows = this.db.prepare('SELECT * FROM candidate_confirmations').all() as Array<Record<string, unknown>>;
    const offerRows = this.db.prepare('SELECT * FROM offer_letters').all() as Array<Record<string, unknown>>;
    const auditRows = this.db
      .prepare(
        "SELECT resource_id, metadata_json FROM audit_log WHERE resource_type = 'candidate' AND action IN ('CANDIDATE_CREATE', 'CANDIDATE_PUBLIC_REGISTER', 'CANDIDATE_GOOGLE_FORM_SYNC', 'CANDIDATE_RESUME_ATTACH') ORDER BY id DESC"
      )
      .all() as Array<{ resource_id: string; metadata_json: string }>;

    const confMap = new Map(confRows.map((r) => [String(r.candidate_id), this.mapConfirmation(r)]));
    const offerMap = new Map(offerRows.map((r) => [String(r.candidate_id), this.mapOfferLetter(r)]));
    const extrasMap = new Map<
      string,
      {
        current_address: string | null;
        date_of_birth: string | null;
        supporting_doc_filename: string | null;
        source: string | null;
        resume_url: string | null;
        resume_text: string | null;
        detected_skills: string[];
      }
    >();
    for (const a of auditRows) {
      const meta = JSON.parse(a.metadata_json || '{}') as Record<string, unknown>;
      const prev = extrasMap.get(a.resource_id) ?? {
        current_address: null,
        date_of_birth: null,
        supporting_doc_filename: null,
        source: null,
        resume_url: null,
        resume_text: null,
        detected_skills: [],
      };
      extrasMap.set(a.resource_id, {
        current_address: prev.current_address ?? (meta.current_address ? String(meta.current_address) : null),
        date_of_birth: prev.date_of_birth ?? (meta.date_of_birth ? String(meta.date_of_birth) : null),
        supporting_doc_filename:
          prev.supporting_doc_filename ?? (meta.supporting_doc_filename ? String(meta.supporting_doc_filename) : null),
        source: prev.source ?? (meta.source ? String(meta.source) : null),
        resume_url: prev.resume_url ?? (meta.resume_url ? String(meta.resume_url) : null),
        resume_text: prev.resume_text ?? (meta.resume_text ? String(meta.resume_text) : null),
        detected_skills:
          prev.detected_skills.length > 0
            ? prev.detected_skills
            : Array.isArray(meta.detected_skills)
              ? meta.detected_skills.map(String)
              : [],
      });
    }

    return candidates.map((candidate) => ({
      candidate,
      confirmation: confMap.get(candidate.id) ?? this.emptyConfirmation(candidate.id),
      offerLetter: offerMap.get(candidate.id) ?? null,
      profileExtras: extrasMap.get(candidate.id) ?? {
        current_address: null,
        date_of_birth: null,
        supporting_doc_filename: null,
        source: null,
        resume_url: null,
        resume_text: null,
        detected_skills: [],
      },
    }));
  }

  async confirmInterviewStep(input: {
    candidateId: string;
    step: 1 | 2 | 3 | 4;
    actorName: string;
    companyName: string;
    notes?: string;
    department?: string;
    annual_ctc?: string;
    joining_date?: string;
    work_location?: string;
    reporting_manager?: string;
  }): Promise<{ entry: CandidateWorkflowEntry; offerAutoCreated: boolean }> {
    const cand = await this.getCandidateById(input.candidateId);
    if (!cand) throw new Error('Candidate not found');

    const existingRow = this.db
      .prepare('SELECT * FROM candidate_confirmations WHERE candidate_id = ?')
      .get(input.candidateId) as Record<string, unknown> | undefined;
    const curr = existingRow ? this.mapConfirmation(existingRow) : this.emptyConfirmation(input.candidateId);

    if (input.step === 2 && !curr.step1_confirmed_at) {
      throw new Error('Confirm Step 1 (Document & Identity) before confirming Step 2');
    }
    if (input.step === 3 && !curr.step2_confirmed_at) {
      throw new Error('Confirm Step 2 (Panel Interview) before confirming Step 3');
    }
    if (input.step === 4 && !curr.step3_confirmed_at) {
      throw new Error('Confirm Step 3 (HR & Package) before confirming Step 4');
    }

    const now = new Date().toISOString();
    const updated: CandidateConfirmationRecord = {
      ...curr,
      id: existingRow ? String(existingRow.id) : crypto.randomUUID(),
      department: input.department?.trim() || curr.department,
      annual_ctc: input.annual_ctc?.trim() || curr.annual_ctc,
      joining_date: input.joining_date?.trim() || curr.joining_date || defaultJoiningDateIso(),
      work_location: input.work_location?.trim() || curr.work_location,
      reporting_manager: input.reporting_manager?.trim() || curr.reporting_manager,
      updated_at: now,
    };

    if (input.step === 1) {
      updated.step1_confirmed_at = now;
      updated.step1_confirmed_by = input.actorName;
      updated.step1_notes = input.notes ?? 'Identity & documents verified';
    } else if (input.step === 2) {
      updated.step2_confirmed_at = now;
      updated.step2_confirmed_by = input.actorName;
      updated.step2_notes = input.notes ?? 'Technical panel round cleared';
    } else if (input.step === 3) {
      updated.step3_confirmed_at = now;
      updated.step3_confirmed_by = input.actorName;
      updated.step3_notes = input.notes ?? 'HR & compensation terms approved';
    } else if (input.step === 4) {
      updated.step4_confirmed_at = now;
      updated.step4_confirmed_by = input.actorName;
      updated.step4_notes = input.notes ?? 'Final approval granted — offer letter generated';
    }

    this.db
      .prepare(
        `INSERT INTO candidate_confirmations (
          id, candidate_id,
          step1_confirmed_at, step1_confirmed_by, step1_notes,
          step2_confirmed_at, step2_confirmed_by, step2_notes,
          step3_confirmed_at, step3_confirmed_by, step3_notes,
          step4_confirmed_at, step4_confirmed_by, step4_notes,
          department, annual_ctc, joining_date, work_location, reporting_manager, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(candidate_id) DO UPDATE SET
          step1_confirmed_at = excluded.step1_confirmed_at,
          step1_confirmed_by = excluded.step1_confirmed_by,
          step1_notes = excluded.step1_notes,
          step2_confirmed_at = excluded.step2_confirmed_at,
          step2_confirmed_by = excluded.step2_confirmed_by,
          step2_notes = excluded.step2_notes,
          step3_confirmed_at = excluded.step3_confirmed_at,
          step3_confirmed_by = excluded.step3_confirmed_by,
          step3_notes = excluded.step3_notes,
          step4_confirmed_at = excluded.step4_confirmed_at,
          step4_confirmed_by = excluded.step4_confirmed_by,
          step4_notes = excluded.step4_notes,
          department = excluded.department,
          annual_ctc = excluded.annual_ctc,
          joining_date = excluded.joining_date,
          work_location = excluded.work_location,
          reporting_manager = excluded.reporting_manager,
          updated_at = excluded.updated_at`
      )
      .run(
        updated.id,
        updated.candidate_id,
        updated.step1_confirmed_at,
        updated.step1_confirmed_by,
        updated.step1_notes,
        updated.step2_confirmed_at,
        updated.step2_confirmed_by,
        updated.step2_notes,
        updated.step3_confirmed_at,
        updated.step3_confirmed_by,
        updated.step3_notes,
        updated.step4_confirmed_at,
        updated.step4_confirmed_by,
        updated.step4_notes,
        updated.department,
        updated.annual_ctc,
        updated.joining_date,
        updated.work_location,
        updated.reporting_manager,
        updated.updated_at
      );

    let offerAutoCreated = false;
    let existingOfferRow = this.db
      .prepare('SELECT * FROM offer_letters WHERE candidate_id = ?')
      .get(cand.id) as Record<string, unknown> | undefined;
    let offerLetter = existingOfferRow ? this.mapOfferLetter(existingOfferRow) : null;

    if (input.step === 4) {
      await this.updateCandidate(cand.id, { check_in_status: 'completed' });
      const freshOffer = buildOfferLetterRecord({
        id: offerLetter?.id,
        companyName: input.companyName,
        candidate: cand,
        confirmation: updated,
        issuedBy: input.actorName,
      });
      this.db
        .prepare(
          `INSERT INTO offer_letters (
            id, offer_code, candidate_id, candidate_code, candidate_name, candidate_email,
            role_title, department, annual_ctc, joining_date, work_location, reporting_manager,
            issued_by, issued_at, letter_text, verification_sha256
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(candidate_id) DO UPDATE SET
            offer_code = excluded.offer_code,
            department = excluded.department,
            annual_ctc = excluded.annual_ctc,
            joining_date = excluded.joining_date,
            work_location = excluded.work_location,
            reporting_manager = excluded.reporting_manager,
            issued_by = excluded.issued_by,
            issued_at = excluded.issued_at,
            letter_text = excluded.letter_text,
            verification_sha256 = excluded.verification_sha256`
        )
        .run(
          freshOffer.id,
          freshOffer.offer_code,
          freshOffer.candidate_id,
          freshOffer.candidate_code,
          freshOffer.candidate_name,
          freshOffer.candidate_email,
          freshOffer.role_title,
          freshOffer.department,
          freshOffer.annual_ctc,
          freshOffer.joining_date,
          freshOffer.work_location,
          freshOffer.reporting_manager,
          freshOffer.issued_by,
          freshOffer.issued_at,
          freshOffer.letter_text,
          freshOffer.verification_sha256
        );
      offerLetter = freshOffer;
      offerAutoCreated = true;
    }

    const refreshedCand = (await this.getCandidateById(cand.id)) ?? cand;
    return {
      entry: { candidate: refreshedCand, confirmation: updated, offerLetter },
      offerAutoCreated,
    };
  }
}
