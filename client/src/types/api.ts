export type UserRole = 'admin' | 'staff';
export type CandidateStatus = 'registered' | 'notified' | 'waiting' | 'checked_in' | 'no_show' | 'completed';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export interface CameraDto {
  id: string;
  name: string;
  location: string;
  stream_type: 'webcam' | 'rtsp' | 'mjpeg' | 'hls';
  stream_url: string | null;
  fps_target: number;
  is_active: boolean;
}

export interface EmployeeDto {
  id: string;
  employee_code: string;
  full_name: string;
  email: string;
  phone: string;
  department: string;
  role_title: string;
  profile_photo_url: string | null;
  has_embedding: boolean;
  consent_signed: boolean;
  is_active: boolean;
  created_at: string;
}

export interface AttendanceLogDto {
  id: string;
  employee_id: string;
  employee_code?: string;
  employee_name?: string;
  department?: string;
  role_title?: string;
  profile_photo_url?: string | null;
  check_in_at: string;
  check_out_at: string | null;
  status: 'checked_in' | 'checked_out';
  match_confidence: number;
  cosine_distance: number;
  camera_id: string | null;
}

export interface CandidateDto {
  id: string;
  candidate_code: string;
  full_name: string;
  email: string;
  phone: string;
  position_applied: string;
  interview_time: string;
  interview_room: string;
  profile_photo_url: string | null;
  resume_filename?: string | null;
  resume_sha256?: string | null;
  has_embedding: boolean;
  check_in_status: CandidateStatus;
  check_in_at: string | null;
  access_token_code: string | null;
  access_token_expires_at: string | null;
  notification_sent_at: string | null;
  last_notification_summary?: string | null;
  last_notification_status?: string | null;
}

export interface UnknownDetectionDto {
  id: string;
  cluster_code: string;
  snapshot_url: string;
  first_seen_at: string;
  last_seen_at: string;
  seen_count: number;
  camera_id: string | null;
  review_status: 'new' | 'reviewed' | 'ignored' | 'promoted';
}

export interface StatsTodayDto {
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

export interface OverlayDetection {
  trackKey: string;
  category: 'employee' | 'candidate' | 'uncertain' | 'unknown';
  subjectId?: string;
  code: string;
  label: string;
  subtitle: string;
  bbox: { x: number; y: number; width: number; height: number };
  cosineDistance: number;
  confidence: number;
  qualityScore: number;
  livenessScore: number;
  statusText: string;
  cooldownRemainingMinutes?: number;
}

export interface HealthDto {
  status: string;
  companyName: string;
  dbDriver: string;
  faceProvider: { ok: boolean; provider: string; model: string };
  notifierProvider: string;
  latency: { p50: number; p95: number };
  cachedEmbeddings: number;
}

export interface CandidateConfirmationDto {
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

export interface OfferLetterDto {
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

export interface CandidateProfileExtrasDto {
  current_address: string | null;
  date_of_birth: string | null;
  supporting_doc_filename: string | null;
  source: string | null;
  resume_url: string | null;
  resume_text: string | null;
  detected_skills: string[];
}

export interface CandidateWorkflowDto {
  candidate: CandidateDto;
  confirmation: CandidateConfirmationDto;
  offerLetter: OfferLetterDto | null;
  profileExtras?: CandidateProfileExtrasDto;
}
