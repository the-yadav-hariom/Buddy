export type UserRole = 'admin' | 'staff';
export type CandidateCheckInStatus = 'registered' | 'notified' | 'waiting' | 'checked_in' | 'no_show' | 'completed';
export type UnknownReviewStatus = 'new' | 'reviewed' | 'ignored' | 'promoted';
export type AttendanceStatus = 'checked_in' | 'checked_out';

export interface UserRecord {
  id: string;
  email: string;
  full_name: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface CameraRecord {
  id: string;
  name: string;
  location: string;
  stream_type: 'webcam' | 'rtsp' | 'mjpeg' | 'hls';
  stream_url: string | null;
  fps_target: number;
  is_active: boolean;
  created_at: string;
}

export interface EmployeeRecord {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string;
  department: string;
  role_title: string;
  profile_photo_url: string | null;
  face_embedding?: number[] | null;
  has_embedding: boolean;
  consent_signed: boolean;
  consent_signed_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AttendanceLogRecord {
  id: string;
  employee_id: string;
  employee_code?: string;
  employee_name?: string;
  department?: string;
  role_title?: string;
  profile_photo_url?: string | null;
  check_in_at: string;
  check_out_at: string | null;
  status: AttendanceStatus;
  match_confidence: number;
  cosine_distance: number;
  snapshot_url: string | null;
  camera_id: string | null;
}

export interface UnknownDetectionRecord {
  id: string;
  cluster_code: string;
  snapshot_url: string;
  face_embedding?: number[] | null;
  first_seen_at: string;
  last_seen_at: string;
  seen_count: number;
  camera_id: string | null;
  review_status: UnknownReviewStatus;
  promoted_to_type: 'employee' | 'candidate' | null;
  promoted_to_id: string | null;
  expires_at: string;
}

export interface CandidateRecord {
  id: string;
  candidate_code: string;
  full_name: string;
  email: string;
  phone: string;
  position_applied: string;
  interview_time: string;
  interview_room: string;
  profile_photo_url: string | null;
  resume_filename: string | null;
  resume_sha256: string | null;
  face_embedding?: number[] | null;
  has_embedding: boolean;
  check_in_status: CandidateCheckInStatus;
  check_in_at: string | null;
  access_token_code: string | null;
  access_token_expires_at: string | null;
  notification_sent_at: string | null;
  last_notification_summary?: string | null;
  last_notification_status?: string | null;
  consent_signed: boolean;
  created_at: string;
  updated_at: string;
}

export interface NotificationRecord {
  id: string;
  candidate_id: string;
  channel: 'whatsapp' | 'email' | 'sms';
  template: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  provider_message_id: string | null;
  sent_at: string;
  error: string | null;
}

export interface AuditLogRecord {
  id: number;
  actor_id: string;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface CandidateConfirmationRecord {
  id: string;
  candidate_id: string;
  step1_confirmed_at: string | null;
  step1_confirmed_by: string | null;
  step1_notes: string | null;
  step2_confirmed_at: string | null;
  step2_confirmed_by: string | null;
  step2_notes: string | null;
  step3_confirmed_at: string | null;
  step3_confirmed_by: string | null;
  step3_notes: string | null;
  step4_confirmed_at: string | null;
  step4_confirmed_by: string | null;
  step4_notes: string | null;
  department: string;
  annual_ctc: string;
  joining_date: string;
  work_location: string;
  reporting_manager: string;
  updated_at: string;
}

export interface OfferLetterRecord {
  id: string;
  offer_code: string;
  candidate_id: string;
  candidate_code: string;
  candidate_name: string;
  candidate_email: string;
  role_title: string;
  department: string;
  annual_ctc: string;
  joining_date: string;
  work_location: string;
  reporting_manager: string;
  issued_by: string;
  issued_at: string;
  letter_text: string;
  verification_sha256: string;
}

export interface CandidateProfileExtras {
  current_address: string | null;
  date_of_birth: string | null;
  supporting_doc_filename: string | null;
  source: string | null;
  resume_url: string | null;
  resume_text: string | null;
  detected_skills: string[];
}

export interface CandidateWorkflowEntry {
  candidate: CandidateRecord;
  confirmation: CandidateConfirmationRecord;
  offerLetter: OfferLetterRecord | null;
  profileExtras?: CandidateProfileExtras;
}

export interface EmbeddingCandidateEntry {
  subjectType: 'employee' | 'candidate';
  id: string;
  code: string;
  fullName: string;
  departmentOrPosition: string;
  embedding: number[];
}

export interface StatsTodaySummary {
  date: string;
  employeesPresentToday: number;
  employeesTotal: number;
  unknownDetectionsToday: number;
  unknownDetectionsTotal: number;
  candidatesWaiting: number;
  candidatesCheckedIn: number;
  candidatesNotified: number;
  candidatesTotal: number;
  activeCameras: number;
}

export interface BiometricRepository {
  init(): Promise<void>;
  close(): Promise<void>;

  // Users & Auth
  findUserByEmail(email: string): Promise<UserRecord | null>;
  createUser(input: Omit<UserRecord, 'id' | 'created_at'>): Promise<UserRecord>;

  // Cameras
  listCameras(): Promise<CameraRecord[]>;
  upsertCamera(input: Omit<CameraRecord, 'created_at'>): Promise<CameraRecord>;

  // Employees
  listEmployees(params?: { search?: string; department?: string; activeOnly?: boolean }): Promise<EmployeeRecord[]>;
  getEmployeeById(id: string): Promise<EmployeeRecord | null>;
  createEmployee(input: {
    employee_code: string;
    full_name: string;
    email: string;
    phone: string;
    department: string;
    role_title?: string;
    profile_photo_url?: string | null;
    consent_signed?: boolean;
  }): Promise<EmployeeRecord>;
  updateEmployee(id: string, patch: Partial<{
    full_name: string;
    email: string;
    phone: string;
    department: string;
    role_title: string;
    is_active: boolean;
  }>): Promise<EmployeeRecord | null>;
  deleteEmployee(id: string): Promise<boolean>;
  saveEmployeeEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<EmployeeRecord | null>;

  // Attendance
  listAttendance(params?: { date?: string; employeeId?: string }): Promise<AttendanceLogRecord[]>;
  getLatestAttendanceForEmployee(employeeId: string): Promise<AttendanceLogRecord | null>;
  createAttendanceCheckIn(input: {
    employee_id: string;
    match_confidence: number;
    cosine_distance: number;
    snapshot_url: string | null;
    camera_id: string | null;
  }): Promise<AttendanceLogRecord>;
  updateAttendanceCheckOut(logId: string, confidence: number, cosineDistance: number): Promise<AttendanceLogRecord | null>;

  // Candidates
  listCandidates(params?: {
    search?: string;
    status?: string;
    date?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: CandidateRecord[]; total: number }>;
  getCandidateById(id: string): Promise<CandidateRecord | null>;
  createCandidate(input: {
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
  }): Promise<CandidateRecord>;
  getCandidateEmbeddingById(id: string): Promise<number[] | null>;
  updateCandidate(id: string, patch: Partial<{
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
  }>): Promise<CandidateRecord | null>;
  deleteCandidate(id: string): Promise<boolean>;
  saveCandidateEmbedding(id: string, embedding: number[], photoUrl: string | null): Promise<CandidateRecord | null>;

  // Notifications
  createNotification(input: Omit<NotificationRecord, 'id' | 'sent_at'>): Promise<NotificationRecord>;
  listNotifications(candidateId?: string): Promise<NotificationRecord[]>;

  // Unknown detections
  listUnknownDetections(status?: string): Promise<UnknownDetectionRecord[]>;
  getUnknownDetectionById(id: string): Promise<UnknownDetectionRecord | null>;
  createOrClusterUnknown(input: {
    embedding: number[];
    snapshot_url: string;
    camera_id: string | null;
    clusterThreshold: number;
    retentionDays: number;
  }): Promise<{ record: UnknownDetectionRecord; isNewCluster: boolean }>;
  updateUnknownStatus(
    id: string,
    status: UnknownReviewStatus,
    promotedTo?: { type: 'employee' | 'candidate'; id: string }
  ): Promise<UnknownDetectionRecord | null>;
  deleteUnknownDetection(id: string): Promise<boolean>;

  // Embeddings & Stats & Retention & Audit
  getAllActiveEmbeddings(): Promise<EmbeddingCandidateEntry[]>;
  getStatsToday(): Promise<StatsTodaySummary>;
  purgeExpiredBiometrics(candidatePurgeHours: number): Promise<{ unknownPurged: number; candidateVectorsPurged: number }>;
  writeAuditLog(entry: Omit<AuditLogRecord, 'id' | 'created_at'>): Promise<void>;
  listAuditLogs(limit?: number): Promise<AuditLogRecord[]>;

  // 4-Step Interview Confirmation & Auto Offer Letter
  listCandidateWorkflows(): Promise<CandidateWorkflowEntry[]>;
  confirmInterviewStep(input: {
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
  }): Promise<{ entry: CandidateWorkflowEntry; offerAutoCreated: boolean }>;
}
