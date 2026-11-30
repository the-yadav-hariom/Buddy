import crypto from 'node:crypto';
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

interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
  end(): Promise<void>;
}

/**
 * Production PostgreSQL 15+ repository backed by pgvector HNSW cosine distance (<=>).
 * Loaded dynamically when DB_DRIVER=postgres so local runs without pg installed remain zero-dep.
 */
export class PgVectorRepository implements BiometricRepository {
  private readonly connectionString: string;
  private pool!: PgPoolLike;

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  async init(): Promise<void> {
    const modName = 'pg';
    const pgMod = (await import(modName)) as { Pool: new (cfg: { connectionString: string }) => PgPoolLike };
    this.pool = new pgMod.Pool({ connectionString: this.connectionString });
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    await this.pool?.end();
  }

  private toPgVector(vec: number[]): string {
    return `[${vec.join(',')}]`;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      email: String(r.email),
      full_name: String(r.full_name),
      password_hash: String(r.password_hash),
      role: String(r.role) as 'admin' | 'staff',
      is_active: Boolean(r.is_active),
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }

  async createUser(input: Omit<UserRecord, 'id' | 'created_at'>): Promise<UserRecord> {
    const res = await this.pool.query(
      'INSERT INTO users (email, full_name, password_hash, role, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [input.email, input.full_name, input.password_hash, input.role, input.is_active]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      email: String(r.email),
      full_name: String(r.full_name),
      password_hash: String(r.password_hash),
      role: String(r.role) as 'admin' | 'staff',
      is_active: Boolean(r.is_active),
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }

  async listCameras(): Promise<CameraRecord[]> {
    const res = await this.pool.query('SELECT * FROM cameras ORDER BY id ASC');
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      location: String(r.location),
      stream_type: String(r.stream_type) as CameraRecord['stream_type'],
      stream_url: r.stream_url ? String(r.stream_url) : null,
      fps_target: Number(r.fps_target),
      is_active: Boolean(r.is_active),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async upsertCamera(input: Omit<CameraRecord, 'created_at'>): Promise<CameraRecord> {
    const res = await this.pool.query(
      `INSERT INTO cameras (id, name, location, stream_type, stream_url, fps_target, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, location = EXCLUDED.location,
       stream_type = EXCLUDED.stream_type, stream_url = EXCLUDED.stream_url, fps_target = EXCLUDED.fps_target, is_active = EXCLUDED.is_active
       RETURNING *`,
      [input.id, input.name, input.location, input.stream_type, input.stream_url, input.fps_target, input.is_active]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      name: String(r.name),
      location: String(r.location),
      stream_type: String(r.stream_type) as CameraRecord['stream_type'],
      stream_url: r.stream_url ? String(r.stream_url) : null,
      fps_target: Number(r.fps_target),
      is_active: Boolean(r.is_active),
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }

  private mapEmp(r: Record<string, unknown>): EmployeeRecord {
    return {
      id: String(r.id),
      employee_code: String(r.employee_code),
      full_name: String(r.full_name),
      email: String(r.email),
      phone: String(r.phone),
      department: String(r.department),
      role_title: String(r.role_title ?? 'Staff Engineer'),
      profile_photo_url: r.profile_photo_url ? String(r.profile_photo_url) : null,
      has_embedding: Boolean(r.has_embedding),
      consent_signed: Boolean(r.consent_signed),
      consent_signed_at: r.consent_signed_at ? new Date(String(r.consent_signed_at)).toISOString() : null,
      is_active: Boolean(r.is_active),
      created_at: new Date(String(r.created_at)).toISOString(),
      updated_at: new Date(String(r.updated_at)).toISOString(),
    };
  }

  async listEmployees(params?: { search?: string; department?: string; activeOnly?: boolean }): Promise<EmployeeRecord[]> {
    const res = await this.pool.query(
      'SELECT id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, (face_embedding IS NOT NULL) AS has_embedding, consent_signed, consent_signed_at, is_active, created_at, updated_at FROM employees ORDER BY created_at DESC'
    );
    let items = res.rows.map((r) => this.mapEmp(r));
    if (params?.activeOnly) items = items.filter((e) => e.is_active);
    if (params?.department && params.department !== 'all') {
      items = items.filter((e) => e.department.toLowerCase().includes(params.department!.toLowerCase()));
    }
    if (params?.search) {
      const q = params.search.toLowerCase();
      items = items.filter((e) => [e.employee_code, e.full_name, e.email, e.department].join(' ').toLowerCase().includes(q));
    }
    return items;
  }

  async getEmployeeById(id: string): Promise<EmployeeRecord | null> {
    const res = await this.pool.query(
      'SELECT id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, (face_embedding IS NOT NULL) AS has_embedding, consent_signed, consent_signed_at, is_active, created_at, updated_at FROM employees WHERE id = $1',
      [id]
    );
    return res.rows[0] ? this.mapEmp(res.rows[0]) : null;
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
    const res = await this.pool.query(
      `INSERT INTO employees (employee_code, full_name, email, phone, department, role_title, profile_photo_url, consent_signed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, (face_embedding IS NOT NULL) AS has_embedding, consent_signed, consent_signed_at, is_active, created_at, updated_at`,
      [
        input.employee_code,
        input.full_name,
        input.email,
        input.phone,
        input.department,
        input.role_title ?? 'Staff Engineer',
        input.profile_photo_url ?? null,
        input.consent_signed !== false,
      ]
    );
    return this.mapEmp(res.rows[0]);
  }

  async updateEmployee(
    id: string,
    patch: Partial<{ full_name: string; email: string; phone: string; department: string; role_title: string; is_active: boolean }>
  ): Promise<EmployeeRecord | null> {
    const res = await this.pool.query(
      `UPDATE employees SET
        full_name = COALESCE($2, full_name), email = COALESCE($3, email), phone = COALESCE($4, phone),
        department = COALESCE($5, department), role_title = COALESCE($6, role_title), is_active = COALESCE($7, is_active),
        updated_at = NOW()
       WHERE id = $1
       RETURNING id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, (face_embedding IS NOT NULL) AS has_embedding, consent_signed, consent_signed_at, is_active, created_at, updated_at`,
      [id, patch.full_name ?? null, patch.email ?? null, patch.phone ?? null, patch.department ?? null, patch.role_title ?? null, patch.is_active ?? null]
    );
    return res.rows[0] ? this.mapEmp(res.rows[0]) : null;
  }

  async deleteEmployee(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM employees WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async saveEmployeeEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<EmployeeRecord | null> {
    const res = await this.pool.query(
      `UPDATE employees SET face_embedding = $2::vector, profile_photo_url = COALESCE($3, profile_photo_url), updated_at = NOW()
       WHERE id = $1
       RETURNING id, employee_code, full_name, email, phone, department, role_title, profile_photo_url, (face_embedding IS NOT NULL) AS has_embedding, consent_signed, consent_signed_at, is_active, created_at, updated_at`,
      [id, this.toPgVector(embedding), photoUrl]
    );
    return res.rows[0] ? this.mapEmp(res.rows[0]) : null;
  }

  async listAttendance(params?: { date?: string; employeeId?: string }): Promise<AttendanceLogRecord[]> {
    const res = await this.pool.query(
      `SELECT a.*, e.employee_code, e.full_name AS employee_name, e.department, e.role_title, e.profile_photo_url
       FROM attendance_logs a JOIN employees e ON e.id = a.employee_id ORDER BY a.check_in_at DESC LIMIT 200`
    );
    let items = res.rows.map((r) => ({
      id: String(r.id),
      employee_id: String(r.employee_id),
      employee_code: String(r.employee_code),
      employee_name: String(r.employee_name),
      department: String(r.department),
      role_title: String(r.role_title),
      profile_photo_url: r.profile_photo_url ? String(r.profile_photo_url) : null,
      check_in_at: new Date(String(r.check_in_at)).toISOString(),
      check_out_at: r.check_out_at ? new Date(String(r.check_out_at)).toISOString() : null,
      status: String(r.status) as AttendanceLogRecord['status'],
      match_confidence: Number(r.match_confidence),
      cosine_distance: Number(r.cosine_distance),
      snapshot_url: r.snapshot_url ? String(r.snapshot_url) : null,
      camera_id: r.camera_id ? String(r.camera_id) : null,
    }));
    if (params?.date) items = items.filter((i) => i.check_in_at.startsWith(params.date!));
    if (params?.employeeId) items = items.filter((i) => i.employee_id === params.employeeId);
    return items;
  }

  async getLatestAttendanceForEmployee(employeeId: string): Promise<AttendanceLogRecord | null> {
    const res = await this.pool.query(
      'SELECT * FROM attendance_logs WHERE employee_id = $1 ORDER BY check_in_at DESC LIMIT 1',
      [employeeId]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      employee_id: String(r.employee_id),
      check_in_at: new Date(String(r.check_in_at)).toISOString(),
      check_out_at: r.check_out_at ? new Date(String(r.check_out_at)).toISOString() : null,
      status: String(r.status) as AttendanceLogRecord['status'],
      match_confidence: Number(r.match_confidence),
      cosine_distance: Number(r.cosine_distance),
      snapshot_url: r.snapshot_url ? String(r.snapshot_url) : null,
      camera_id: r.camera_id ? String(r.camera_id) : null,
    };
  }

  async createAttendanceCheckIn(input: {
    employee_id: string;
    match_confidence: number;
    cosine_distance: number;
    snapshot_url: string | null;
    camera_id: string | null;
  }): Promise<AttendanceLogRecord> {
    const res = await this.pool.query(
      `INSERT INTO attendance_logs (employee_id, status, match_confidence, cosine_distance, snapshot_url, camera_id)
       VALUES ($1, 'checked_in', $2, $3, $4, $5) RETURNING id`,
      [input.employee_id, input.match_confidence, input.cosine_distance, input.snapshot_url, input.camera_id]
    );
    const list = await this.listAttendance({ employeeId: input.employee_id });
    return list.find((l) => l.id === String(res.rows[0].id)) ?? list[0];
  }

  async updateAttendanceCheckOut(logId: string, confidence: number, cosineDist: number): Promise<AttendanceLogRecord | null> {
    await this.pool.query(
      "UPDATE attendance_logs SET check_out_at = NOW(), status = 'checked_out', match_confidence = $2, cosine_distance = $3 WHERE id = $1",
      [logId, confidence, cosineDist]
    );
    const list = await this.listAttendance();
    return list.find((l) => l.id === logId) ?? null;
  }

  private mapCand(r: Record<string, unknown>): CandidateRecord {
    return {
      id: String(r.id),
      candidate_code: String(r.candidate_code),
      full_name: String(r.full_name),
      email: String(r.email),
      phone: String(r.phone),
      position_applied: String(r.position_applied),
      interview_time: new Date(String(r.interview_time)).toISOString(),
      interview_room: String(r.interview_room),
      profile_photo_url: r.profile_photo_url ? String(r.profile_photo_url) : null,
      resume_filename: r.resume_filename ? String(r.resume_filename) : null,
      resume_sha256: r.resume_sha256 ? String(r.resume_sha256) : null,
      has_embedding: Boolean(r.has_embedding),
      check_in_status: String(r.check_in_status) as CandidateCheckInStatus,
      check_in_at: r.check_in_at ? new Date(String(r.check_in_at)).toISOString() : null,
      access_token_code: r.access_token_code ? String(r.access_token_code) : null,
      access_token_expires_at: r.access_token_expires_at ? new Date(String(r.access_token_expires_at)).toISOString() : null,
      notification_sent_at: r.notification_sent_at ? new Date(String(r.notification_sent_at)).toISOString() : null,
      last_notification_summary: r.last_notification_summary ? String(r.last_notification_summary) : null,
      last_notification_status: r.last_notification_status ? String(r.last_notification_status) : null,
      consent_signed: Boolean(r.consent_signed),
      created_at: new Date(String(r.created_at)).toISOString(),
      updated_at: new Date(String(r.updated_at)).toISOString(),
    };
  }

  async listCandidates(params?: {
    search?: string;
    status?: string;
    date?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: CandidateRecord[]; total: number }> {
    const res = await this.pool.query(
      `SELECT c.id, c.candidate_code, c.full_name, c.email, c.phone, c.position_applied, c.interview_time, c.interview_room,
        c.profile_photo_url, c.resume_filename, c.resume_sha256, (c.face_embedding IS NOT NULL) AS has_embedding, c.check_in_status, c.check_in_at,
        c.access_token_code, c.access_token_expires_at, c.notification_sent_at, c.consent_signed, c.created_at, c.updated_at,
        (SELECT n.template FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_summary,
        (SELECT n.status FROM notifications n WHERE n.candidate_id = c.id ORDER BY n.sent_at DESC LIMIT 1) AS last_notification_status
       FROM candidates c ORDER BY c.interview_time ASC`
    );
    let items = res.rows.map((r) => this.mapCand(r));
    if (params?.status && params.status !== 'all') items = items.filter((c) => c.check_in_status === params.status);
    if (params?.date) items = items.filter((c) => c.interview_time.startsWith(params.date!));
    if (params?.search) {
      const q = params.search.toLowerCase();
      items = items.filter((c) =>
        [c.candidate_code, c.full_name, c.position_applied, c.interview_room, c.access_token_code ?? ''].join(' ').toLowerCase().includes(q)
      );
    }
    const total = items.length;
    const page = Math.max(1, params?.page ?? 1);
    const limit = Math.max(1, Math.min(100, params?.limit ?? 20));
    return { items: items.slice((page - 1) * limit, page * limit), total };
  }

  async getCandidateById(id: string): Promise<CandidateRecord | null> {
    const res = await this.pool.query(
      `SELECT id, candidate_code, full_name, email, phone, position_applied, interview_time, interview_room,
        profile_photo_url, resume_filename, resume_sha256, (face_embedding IS NOT NULL) AS has_embedding, check_in_status, check_in_at,
        access_token_code, access_token_expires_at, notification_sent_at, consent_signed, created_at, updated_at
       FROM candidates WHERE id = $1`,
      [id]
    );
    return res.rows[0] ? this.mapCand(res.rows[0]) : null;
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
    const candidateCode = input.candidate_code ?? `CAND-${Math.floor(1000 + Math.random() * 9000)}`;
    const tokenCode = `#TK-${Math.floor(1000 + Math.random() * 9000)}`;
    const tokenHash = crypto.createHash('sha256').update(`${candidateCode}:${tokenCode}:${Date.now()}`).digest('hex');
    const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const res = await this.pool.query(
      `INSERT INTO candidates (candidate_code, full_name, email, phone, position_applied, interview_time, interview_room, profile_photo_url, resume_filename, resume_sha256, check_in_status, access_token_hash, access_token_code, access_token_expires_at, consent_signed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'registered', $11, $12, $13, $14)
       RETURNING id`,
      [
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
        input.consent_signed !== false,
      ]
    );
    return (await this.getCandidateById(String(res.rows[0].id)))!;
  }

  async getCandidateEmbeddingById(id: string): Promise<number[] | null> {
    const res = await this.pool.query('SELECT face_embedding::text AS vec_text FROM candidates WHERE id = $1', [id]);
    const txt = res.rows[0]?.vec_text;
    if (!txt) return null;
    return String(txt).replace(/^\[|\]$/g, '').split(',').filter(Boolean).map(Number);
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
    await this.pool.query(
      `UPDATE candidates SET
        full_name = COALESCE($2, full_name), email = COALESCE($3, email), phone = COALESCE($4, phone),
        position_applied = COALESCE($5, position_applied), interview_time = COALESCE($6, interview_time),
        interview_room = COALESCE($7, interview_room), check_in_status = COALESCE($8, check_in_status),
        check_in_at = COALESCE($9, check_in_at), access_token_hash = COALESCE($10, access_token_hash),
        access_token_code = COALESCE($11, access_token_code), access_token_expires_at = COALESCE($12, access_token_expires_at),
        notification_sent_at = COALESCE($13, notification_sent_at), updated_at = NOW()
       WHERE id = $1`,
      [
        id,
        patch.full_name ?? null,
        patch.email ?? null,
        patch.phone ?? null,
        patch.position_applied ?? null,
        patch.interview_time ?? null,
        patch.interview_room ?? null,
        patch.check_in_status ?? null,
        patch.check_in_at ?? null,
        patch.access_token_hash ?? null,
        patch.access_token_code ?? null,
        patch.access_token_expires_at ?? null,
        patch.notification_sent_at ?? null,
      ]
    );
    return this.getCandidateById(id);
  }

  async deleteCandidate(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM candidates WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async saveCandidateEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<CandidateRecord | null> {
    await this.pool.query(
      'UPDATE candidates SET face_embedding = $2::vector, profile_photo_url = COALESCE($3, profile_photo_url), updated_at = NOW() WHERE id = $1',
      [id, this.toPgVector(embedding), photoUrl]
    );
    return this.getCandidateById(id);
  }

  async createNotification(input: Omit<NotificationRecord, 'id' | 'sent_at'>): Promise<NotificationRecord> {
    const res = await this.pool.query(
      `INSERT INTO notifications (candidate_id, channel, template, payload, status, provider_message_id, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [input.candidate_id, input.channel, input.template, JSON.stringify(input.payload), input.status, input.provider_message_id, input.error]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      candidate_id: String(r.candidate_id),
      channel: String(r.channel) as NotificationRecord['channel'],
      template: String(r.template),
      payload: (r.payload ?? {}) as Record<string, unknown>,
      status: String(r.status) as NotificationRecord['status'],
      provider_message_id: r.provider_message_id ? String(r.provider_message_id) : null,
      sent_at: new Date(String(r.sent_at)).toISOString(),
      error: r.error ? String(r.error) : null,
    };
  }

  async listNotifications(candidateId?: string): Promise<NotificationRecord[]> {
    const res = candidateId
      ? await this.pool.query('SELECT * FROM notifications WHERE candidate_id = $1 ORDER BY sent_at DESC', [candidateId])
      : await this.pool.query('SELECT * FROM notifications ORDER BY sent_at DESC LIMIT 50');
    return res.rows.map((r) => ({
      id: String(r.id),
      candidate_id: String(r.candidate_id),
      channel: String(r.channel) as NotificationRecord['channel'],
      template: String(r.template),
      payload: (r.payload ?? {}) as Record<string, unknown>,
      status: String(r.status) as NotificationRecord['status'],
      provider_message_id: r.provider_message_id ? String(r.provider_message_id) : null,
      sent_at: new Date(String(r.sent_at)).toISOString(),
      error: r.error ? String(r.error) : null,
    }));
  }

  async listUnknownDetections(status?: string): Promise<UnknownDetectionRecord[]> {
    const res =
      status && status !== 'all'
        ? await this.pool.query(
            'SELECT id, cluster_code, snapshot_url, first_seen_at, last_seen_at, seen_count, camera_id, review_status, promoted_to_type, promoted_to_id, expires_at FROM unknown_detections WHERE review_status = $1 ORDER BY last_seen_at DESC',
            [status]
          )
        : await this.pool.query(
            'SELECT id, cluster_code, snapshot_url, first_seen_at, last_seen_at, seen_count, camera_id, review_status, promoted_to_type, promoted_to_id, expires_at FROM unknown_detections ORDER BY last_seen_at DESC'
          );

    return res.rows.map((r) => ({
      id: String(r.id),
      cluster_code: String(r.cluster_code),
      snapshot_url: String(r.snapshot_url),
      first_seen_at: new Date(String(r.first_seen_at)).toISOString(),
      last_seen_at: new Date(String(r.last_seen_at)).toISOString(),
      seen_count: Number(r.seen_count),
      camera_id: r.camera_id ? String(r.camera_id) : null,
      review_status: String(r.review_status) as UnknownReviewStatus,
      promoted_to_type: r.promoted_to_type ? (String(r.promoted_to_type) as 'employee' | 'candidate') : null,
      promoted_to_id: r.promoted_to_id ? String(r.promoted_to_id) : null,
      expires_at: new Date(String(r.expires_at)).toISOString(),
    }));
  }

  async getUnknownDetectionById(id: string): Promise<UnknownDetectionRecord | null> {
    const res = await this.pool.query('SELECT *, face_embedding::text AS vec_text FROM unknown_detections WHERE id = $1', [id]);
    const r = res.rows[0];
    if (!r) return null;
    const vecStr = String(r.vec_text || '[]');
    const embedding = vecStr.replace(/^\[|\]$/g, '').split(',').filter(Boolean).map(Number);
    return {
      id: String(r.id),
      cluster_code: String(r.cluster_code),
      snapshot_url: String(r.snapshot_url),
      face_embedding: embedding,
      first_seen_at: new Date(String(r.first_seen_at)).toISOString(),
      last_seen_at: new Date(String(r.last_seen_at)).toISOString(),
      seen_count: Number(r.seen_count),
      camera_id: r.camera_id ? String(r.camera_id) : null,
      review_status: String(r.review_status) as UnknownReviewStatus,
      promoted_to_type: r.promoted_to_type ? (String(r.promoted_to_type) as 'employee' | 'candidate') : null,
      promoted_to_id: r.promoted_to_id ? String(r.promoted_to_id) : null,
      expires_at: new Date(String(r.expires_at)).toISOString(),
    };
  }

  async createOrClusterUnknown(input: {
    embedding: number[];
    snapshot_url: string;
    camera_id: string | null;
    clusterThreshold: number;
    retentionDays: number;
  }): Promise<{ record: UnknownDetectionRecord; isNewCluster: boolean }> {
    const vecLiteral = this.toPgVector(input.embedding);
    const nearest = await this.pool.query(
      `SELECT id, (face_embedding <=> $1::vector) AS dist
       FROM unknown_detections
       WHERE review_status IN ('new', 'reviewed')
       ORDER BY face_embedding <=> $1::vector ASC
       LIMIT 1`,
      [vecLiteral]
    );

    if (nearest.rows[0] && Number(nearest.rows[0].dist) <= input.clusterThreshold) {
      const id = String(nearest.rows[0].id);
      await this.pool.query(
        'UPDATE unknown_detections SET last_seen_at = NOW(), seen_count = seen_count + 1, camera_id = COALESCE($2, camera_id) WHERE id = $1',
        [id, input.camera_id]
      );
      const updated = (await this.getUnknownDetectionById(id))!;
      delete updated.face_embedding;
      return { record: updated, isNewCluster: false };
    }

    const clusterCode = `#U-${Math.floor(100 + Math.random() * 900)}`;
    const expiresAt = new Date(Date.now() + input.retentionDays * 86400 * 1000).toISOString();
    const res = await this.pool.query(
      `INSERT INTO unknown_detections (cluster_code, snapshot_url, face_embedding, camera_id, expires_at)
       VALUES ($1, $2, $3::vector, $4, $5) RETURNING id`,
      [clusterCode, input.snapshot_url, vecLiteral, input.camera_id, expiresAt]
    );
    const created = (await this.getUnknownDetectionById(String(res.rows[0].id)))!;
    delete created.face_embedding;
    return { record: created, isNewCluster: true };
  }

  async updateUnknownStatus(
    id: string,
    status: UnknownReviewStatus,
    promotedTo?: { type: 'employee' | 'candidate'; id: string }
  ): Promise<UnknownDetectionRecord | null> {
    await this.pool.query(
      'UPDATE unknown_detections SET review_status = $2, promoted_to_type = $3, promoted_to_id = $4 WHERE id = $1',
      [id, status, promotedTo?.type ?? null, promotedTo?.id ?? null]
    );
    const updated = await this.getUnknownDetectionById(id);
    if (updated) delete updated.face_embedding;
    return updated;
  }

  async deleteUnknownDetection(id: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM unknown_detections WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async getAllActiveEmbeddings(): Promise<EmbeddingCandidateEntry[]> {
    const empRes = await this.pool.query(
      'SELECT id, employee_code, full_name, department, face_embedding::text AS vec_text FROM employees WHERE is_active = TRUE AND face_embedding IS NOT NULL'
    );
    const candRes = await this.pool.query(
      "SELECT id, candidate_code, full_name, position_applied, face_embedding::text AS vec_text FROM candidates WHERE check_in_status IN ('registered', 'notified', 'waiting', 'checked_in') AND face_embedding IS NOT NULL"
    );

    const parseVec = (t: unknown): number[] =>
      String(t || '[]').replace(/^\[|\]$/g, '').split(',').filter(Boolean).map(Number);

    return [
      ...empRes.rows.map((r) => ({
        subjectType: 'employee' as const,
        id: String(r.id),
        code: String(r.employee_code),
        fullName: String(r.full_name),
        departmentOrPosition: String(r.department),
        embedding: parseVec(r.vec_text),
      })),
      ...candRes.rows.map((r) => ({
        subjectType: 'candidate' as const,
        id: String(r.id),
        code: String(r.candidate_code),
        fullName: String(r.full_name),
        departmentOrPosition: String(r.position_applied),
        embedding: parseVec(r.vec_text),
      })),
    ];
  }

  async getStatsToday(): Promise<StatsTodaySummary> {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const empTot = Number((await this.pool.query('SELECT COUNT(*) AS cnt FROM employees WHERE is_active = TRUE')).rows[0].cnt);
    const empPres = Number(
      (await this.pool.query("SELECT COUNT(DISTINCT employee_id) AS cnt FROM attendance_logs WHERE status = 'checked_in' AND check_in_at::date = CURRENT_DATE")).rows[0].cnt
    );
    const uNew = Number((await this.pool.query("SELECT COUNT(*) AS cnt FROM unknown_detections WHERE review_status = 'new'")).rows[0].cnt);
    const uAll = Number((await this.pool.query('SELECT COUNT(*) AS cnt FROM unknown_detections')).rows[0].cnt);
    const cWait = Number((await this.pool.query("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'waiting'")).rows[0].cnt);
    const cCheck = Number((await this.pool.query("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'checked_in'")).rows[0].cnt);
    const cNotif = Number((await this.pool.query("SELECT COUNT(*) AS cnt FROM candidates WHERE check_in_status = 'notified'")).rows[0].cnt);
    const cTot = Number((await this.pool.query('SELECT COUNT(*) AS cnt FROM candidates')).rows[0].cnt);
    const cams = Number((await this.pool.query('SELECT COUNT(*) AS cnt FROM cameras WHERE is_active = TRUE')).rows[0].cnt);

    return {
      date: todayPrefix,
      employeesPresentToday: empPres,
      employeesTotal: empTot,
      unknownDetectionsToday: uNew,
      unknownDetectionsTotal: uAll,
      candidatesWaiting: cWait,
      candidatesCheckedIn: cCheck,
      candidatesNotified: cNotif,
      candidatesTotal: cTot,
      activeCameras: cams,
    };
  }

  async purgeExpiredBiometrics(candidatePurgeHours: number): Promise<{ unknownPurged: number; candidateVectorsPurged: number }> {
    const uRes = await this.pool.query('DELETE FROM unknown_detections WHERE expires_at < NOW()');
    const cRes = await this.pool.query(
      "UPDATE candidates SET face_embedding = NULL, profile_photo_url = NULL WHERE check_in_status = 'completed' AND updated_at < NOW() - ($1 || ' hours')::interval AND face_embedding IS NOT NULL",
      [String(candidatePurgeHours)]
    );
    return { unknownPurged: uRes.rowCount ?? 0, candidateVectorsPurged: cRes.rowCount ?? 0 };
  }

  async writeAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<void> {
    await this.pool.query(
      'INSERT INTO audit_log (actor_id, actor_role, action, resource_type, resource_id, metadata) VALUES ($1, $2, $3, $4, $5, $6)',
      [entry.actor_id, entry.actor_role, entry.action, entry.resource_type, entry.resource_id, JSON.stringify(entry.metadata ?? {})]
    );
  }

  async listAuditLogs(limit: number = 50): Promise<AuditLogRecord[]> {
    const res = await this.pool.query('SELECT * FROM audit_log ORDER BY id DESC LIMIT $1', [limit]);
    return res.rows.map((r) => ({
      id: Number(r.id),
      actor_id: String(r.actor_id),
      actor_role: String(r.actor_role),
      action: String(r.action),
      resource_type: String(r.resource_type),
      resource_id: String(r.resource_id),
      metadata: (r.metadata ?? {}) as Record<string, unknown>,
      created_at: new Date(String(r.created_at)).toISOString(),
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

  private mapConfirmation(r: Record<string, unknown>): CandidateConfirmationRecord {
    return {
      id: String(r.id),
      candidate_id: String(r.candidate_id),
      step1_confirmed_at: r.step1_confirmed_at ? new Date(String(r.step1_confirmed_at)).toISOString() : null,
      step1_confirmed_by: r.step1_confirmed_by ? String(r.step1_confirmed_by) : null,
      step1_notes: r.step1_notes ? String(r.step1_notes) : null,
      step2_confirmed_at: r.step2_confirmed_at ? new Date(String(r.step2_confirmed_at)).toISOString() : null,
      step2_confirmed_by: r.step2_confirmed_by ? String(r.step2_confirmed_by) : null,
      step2_notes: r.step2_notes ? String(r.step2_notes) : null,
      step3_confirmed_at: r.step3_confirmed_at ? new Date(String(r.step3_confirmed_at)).toISOString() : null,
      step3_confirmed_by: r.step3_confirmed_by ? String(r.step3_confirmed_by) : null,
      step3_notes: r.step3_notes ? String(r.step3_notes) : null,
      step4_confirmed_at: r.step4_confirmed_at ? new Date(String(r.step4_confirmed_at)).toISOString() : null,
      step4_confirmed_by: r.step4_confirmed_by ? String(r.step4_confirmed_by) : null,
      step4_notes: r.step4_notes ? String(r.step4_notes) : null,
      department: String(r.department ?? 'Engineering'),
      annual_ctc: String(r.annual_ctc ?? 'INR 12,00,000 per annum'),
      joining_date: String(r.joining_date || defaultJoiningDateIso()),
      work_location: String(r.work_location ?? 'Hybrid // HQ'),
      reporting_manager: String(r.reporting_manager ?? 'Engineering Director'),
      updated_at: new Date(String(r.updated_at)).toISOString(),
    };
  }

  private mapOfferLetter(r: Record<string, unknown>): OfferLetterRecord {
    return {
      id: String(r.id),
      offer_code: String(r.offer_code),
      candidate_id: String(r.candidate_id),
      candidate_code: String(r.candidate_code),
      candidate_name: String(r.candidate_name),
      candidate_email: String(r.candidate_email),
      role_title: String(r.role_title),
      department: String(r.department),
      annual_ctc: String(r.annual_ctc),
      joining_date: String(r.joining_date),
      work_location: String(r.work_location),
      reporting_manager: String(r.reporting_manager),
      issued_by: String(r.issued_by),
      issued_at: new Date(String(r.issued_at)).toISOString(),
      letter_text: String(r.letter_text),
      verification_sha256: String(r.verification_sha256),
    };
  }

  async listCandidateWorkflows(): Promise<CandidateWorkflowEntry[]> {
    const { items: candidates } = await this.listCandidates({ limit: 100 });
    const confRes = await this.pool.query('SELECT * FROM candidate_confirmations');
    const offerRes = await this.pool.query('SELECT * FROM offer_letters');
    const auditRes = await this.pool.query(
      "SELECT resource_id, metadata FROM audit_log WHERE resource_type = 'candidate' AND action IN ('CANDIDATE_CREATE', 'CANDIDATE_PUBLIC_REGISTER', 'CANDIDATE_GOOGLE_FORM_SYNC', 'CANDIDATE_RESUME_ATTACH') ORDER BY id DESC"
    );
    const confMap = new Map(confRes.rows.map((r) => [String(r.candidate_id), this.mapConfirmation(r)]));
    const offerMap = new Map(offerRes.rows.map((r) => [String(r.candidate_id), this.mapOfferLetter(r)]));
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
    for (const a of auditRes.rows) {
      const rid = String(a.resource_id);
      const meta = (a.metadata ?? {}) as Record<string, unknown>;
      const prev = extrasMap.get(rid) ?? {
        current_address: null,
        date_of_birth: null,
        supporting_doc_filename: null,
        source: null,
        resume_url: null,
        resume_text: null,
        detected_skills: [],
      };
      extrasMap.set(rid, {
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

    const existing = await this.pool.query('SELECT * FROM candidate_confirmations WHERE candidate_id = $1', [input.candidateId]);
    const curr = existing.rows[0] ? this.mapConfirmation(existing.rows[0]) : this.emptyConfirmation(input.candidateId);

    if (input.step === 2 && !curr.step1_confirmed_at) throw new Error('Confirm Step 1 before Step 2');
    if (input.step === 3 && !curr.step2_confirmed_at) throw new Error('Confirm Step 2 before Step 3');
    if (input.step === 4 && !curr.step3_confirmed_at) throw new Error('Confirm Step 3 before Step 4');

    const now = new Date().toISOString();
    const updated: CandidateConfirmationRecord = {
      ...curr,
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
    } else {
      updated.step4_confirmed_at = now;
      updated.step4_confirmed_by = input.actorName;
      updated.step4_notes = input.notes ?? 'Final approval granted — offer letter generated';
    }

    await this.pool.query(
      `INSERT INTO candidate_confirmations (
        candidate_id, step1_confirmed_at, step1_confirmed_by, step1_notes,
        step2_confirmed_at, step2_confirmed_by, step2_notes,
        step3_confirmed_at, step3_confirmed_by, step3_notes,
        step4_confirmed_at, step4_confirmed_by, step4_notes,
        department, annual_ctc, joining_date, work_location, reporting_manager, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      ON CONFLICT (candidate_id) DO UPDATE SET
        step1_confirmed_at = EXCLUDED.step1_confirmed_at, step1_confirmed_by = EXCLUDED.step1_confirmed_by, step1_notes = EXCLUDED.step1_notes,
        step2_confirmed_at = EXCLUDED.step2_confirmed_at, step2_confirmed_by = EXCLUDED.step2_confirmed_by, step2_notes = EXCLUDED.step2_notes,
        step3_confirmed_at = EXCLUDED.step3_confirmed_at, step3_confirmed_by = EXCLUDED.step3_confirmed_by, step3_notes = EXCLUDED.step3_notes,
        step4_confirmed_at = EXCLUDED.step4_confirmed_at, step4_confirmed_by = EXCLUDED.step4_confirmed_by, step4_notes = EXCLUDED.step4_notes,
        department = EXCLUDED.department, annual_ctc = EXCLUDED.annual_ctc, joining_date = EXCLUDED.joining_date,
        work_location = EXCLUDED.work_location, reporting_manager = EXCLUDED.reporting_manager, updated_at = EXCLUDED.updated_at`,
      [
        updated.candidate_id,
        updated.step1_confirmed_at, updated.step1_confirmed_by, updated.step1_notes,
        updated.step2_confirmed_at, updated.step2_confirmed_by, updated.step2_notes,
        updated.step3_confirmed_at, updated.step3_confirmed_by, updated.step3_notes,
        updated.step4_confirmed_at, updated.step4_confirmed_by, updated.step4_notes,
        updated.department, updated.annual_ctc, updated.joining_date,
        updated.work_location, updated.reporting_manager, updated.updated_at,
      ]
    );

    let offerAutoCreated = false;
    const offerRes = await this.pool.query('SELECT * FROM offer_letters WHERE candidate_id = $1', [cand.id]);
    let offerLetter = offerRes.rows[0] ? this.mapOfferLetter(offerRes.rows[0]) : null;
    if (input.step === 4) {
      await this.updateCandidate(cand.id, { check_in_status: 'completed' });
      const freshOffer = buildOfferLetterRecord({
        id: offerLetter?.id,
        companyName: input.companyName,
        candidate: cand,
        confirmation: updated,
        issuedBy: input.actorName,
      });
      await this.pool.query(
        `INSERT INTO offer_letters (
          offer_code, candidate_id, candidate_code, candidate_name, candidate_email,
          role_title, department, annual_ctc, joining_date, work_location, reporting_manager,
          issued_by, issued_at, letter_text, verification_sha256
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT (candidate_id) DO UPDATE SET
          offer_code = EXCLUDED.offer_code, department = EXCLUDED.department, annual_ctc = EXCLUDED.annual_ctc,
          joining_date = EXCLUDED.joining_date, work_location = EXCLUDED.work_location, reporting_manager = EXCLUDED.reporting_manager,
          issued_by = EXCLUDED.issued_by, issued_at = EXCLUDED.issued_at, letter_text = EXCLUDED.letter_text,
          verification_sha256 = EXCLUDED.verification_sha256`,
        [
          freshOffer.offer_code, freshOffer.candidate_id, freshOffer.candidate_code, freshOffer.candidate_name,
          freshOffer.candidate_email, freshOffer.role_title, freshOffer.department, freshOffer.annual_ctc,
          freshOffer.joining_date, freshOffer.work_location, freshOffer.reporting_manager, freshOffer.issued_by,
          freshOffer.issued_at, freshOffer.letter_text, freshOffer.verification_sha256,
        ]
      );
      offerLetter = freshOffer;
      offerAutoCreated = true;
    }

    const refreshedCand = (await this.getCandidateById(cand.id)) ?? cand;
    return { entry: { candidate: refreshedCand, confirmation: updated, offerLetter }, offerAutoCreated };
  }
}
