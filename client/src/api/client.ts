import type {
  AttendanceLogDto,
  AuthUser,
  CameraDto,
  CandidateDto,
  CandidateStatus,
  CandidateWorkflowDto,
  EmployeeDto,
  HealthDto,
  OfferLetterDto,
  OverlayDetection,
  StatsTodayDto,
  UnknownDetectionDto,
} from '../types/api';

let authToken: string | null = localStorage.getItem('buddy_jwt_token');

const RAW_API_BASE =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ?? '';
const API_BASE = RAW_API_BASE.replace(/\/+$/, '');

export function resolveApiUrl(url: string): string {
  if (!API_BASE || /^https?:\/\//i.test(url)) return url;
  return `${API_BASE}${url.startsWith('/') ? url : `/${url}`}`;
}

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (token) {
    localStorage.setItem('buddy_jwt_token', token);
  } else {
    localStorage.removeItem('buddy_jwt_token');
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (authToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const res = await fetch(resolveApiUrl(url), { ...init, headers });
  const ct = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    let msg =
      res.status === 404 && !ct.includes('application/json')
        ? `Request failed (404): API unreachable at ${url}. Set VITE_API_BASE_URL or start backend service.`
        : `Request failed (${res.status})`;
    if (ct.includes('application/json')) {
      const errData = (await res.json()) as { error?: string };
      msg = errData.error ?? msg;
    }
    throw new Error(msg);
  }
  if (ct.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export const apiClient = {
  getHealth: () => request<HealthDto>('/health'),
  getMetricsText: () => request<string>('/metrics'),

  login: async (email: string, password: string) => {
    const res = await request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    return res;
  },

  getMe: () => request<{ user: AuthUser }>('/api/auth/me'),
  getStatsToday: () => request<StatsTodayDto>('/api/stats/today'),

  // Cameras
  listCameras: () => request<{ items: CameraDto[] }>('/api/cameras'),
  upsertCamera: (payload: Omit<CameraDto, 'is_active'> & { is_active?: boolean }) =>
    request<CameraDto>('/api/cameras', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Employees
  listEmployees: (search = '', department = 'all') => {
    const q = new URLSearchParams();
    if (search) q.set('search', search);
    if (department && department !== 'all') q.set('department', department);
    return request<{ items: EmployeeDto[] }>(`/api/employees?${q.toString()}`);
  },
  getEmployeeDetail: (id: string) =>
    request<{ employee: EmployeeDto; attendance: AttendanceLogDto[] }>(`/api/employees/${encodeURIComponent(id)}`),
  createEmployee: (payload: {
    employee_code: string;
    full_name: string;
    email: string;
    phone: string;
    department: string;
    role_title?: string;
    consent_signed?: boolean;
  }) =>
    request<EmployeeDto>('/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  enrollEmployeePhoto: (id: string, imageBase64: string) =>
    request<{ employee: EmployeeDto; quality: Record<string, number> }>(`/api/employees/${encodeURIComponent(id)}/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64 }),
    }),

  // Attendance
  listAttendance: (date?: string) => {
    const q = date ? `?date=${encodeURIComponent(date)}` : '';
    return request<{ items: AttendanceLogDto[] }>(`/api/attendance${q}`);
  },

  // Candidates
  listCandidates: (params: { search?: string; status?: string; date?: string; page?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params.search) q.set('search', params.search);
    if (params.status) q.set('status', params.status);
    if (params.date) q.set('date', params.date);
    if (params.page) q.set('page', String(params.page));
    if (params.limit) q.set('limit', String(params.limit));
    return request<{ items: CandidateDto[]; total: number }>(`/api/candidates?${q.toString()}`);
  },
  parseCandidateResume: (fileBase64: string, filename: string, mimeType: string) =>
    request<{
      filename: string;
      sizeBytes: number;
      sha256: string;
      detected: { full_name: string; email: string; phone: string; position_applied: string; skills: string[] };
      caughtPhotoBase64: string | null;
    }>('/api/candidates/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64, filename, mimeType }),
    }),
  createCandidate: (payload: {
    full_name: string;
    email: string;
    phone: string;
    position_applied: string;
    interview_time: string;
    interview_room?: string;
    resumeBase64?: string;
    resumeFilename?: string;
    resumeMimeType?: string;
    photoBase64?: string;
  }) =>
    request<CandidateDto & { photoCaughtFromResume?: boolean }>('/api/candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  compareCandidateLive: (id: string, payload: { imageBase64?: string; snapshotUrl?: string }) =>
    request<{
      verified: boolean;
      band: 'match' | 'uncertain' | 'unknown';
      cosineDistance: number;
      matchConfidence: number;
      livenessScore: number;
      referencePhotoUrl: string | null;
      liveSnapshotUrl: string;
      candidate: CandidateDto;
    }>(`/api/candidates/${encodeURIComponent(id)}/compare-live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  enrollCandidatePhoto: (id: string, imageBase64: string) =>
    request<{ candidate: CandidateDto }>(`/api/candidates/${encodeURIComponent(id)}/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64 }),
    }),
  notifyCandidate: (
    id: string,
    payload: { template: 'come_in' | 'please_wait' | 'token_only'; channel: 'whatsapp' | 'email' | 'sms'; customMessage?: string; room?: string }
  ) =>
    request<{ candidate: CandidateDto; notification: { id: string; status: string } }>(
      `/api/candidates/${encodeURIComponent(id)}/notify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  updateCandidateStatus: (id: string, status: CandidateStatus) =>
    request<CandidateDto>(`/api/candidates/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }),
  attachCandidateResume: (
    id: string,
    payload: { fileBase64: string; filename: string; mimeType: string }
  ) =>
    request<{ candidate: CandidateDto; resumeUrl: string; resumeText: string; detectedSkills: string[] }>(
      `/api/candidates/${encodeURIComponent(id)}/resume`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  // Unknown detections
  listUnknowns: (status = 'all') => request<{ items: UnknownDetectionDto[] }>(`/api/unknown-detections?status=${status}`),
  ignoreUnknown: (id: string) =>
    request<UnknownDetectionDto>(`/api/unknown-detections/${encodeURIComponent(id)}/ignore`, { method: 'POST' }),
  promoteUnknown: (id: string, payload: Record<string, unknown>) =>
    request<Record<string, unknown>>(`/api/unknown-detections/${encodeURIComponent(id)}/promote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteUnknown: (id: string) =>
    request<{ deleted: boolean }>(`/api/unknown-detections/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Recognition Frame API
  processFrame: (cameraId: string, imageBase64: string) =>
    request<{ cameraId: string; dropped: boolean; latencyMs: number; overlays: OverlayDetection[]; eventsEmitted: string[] }>(
      '/api/recognition/frame',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cameraId, imageBase64 }),
      }
    ),
  fetchCameraSnapshot: (cameraId: string, snapshotUrl: string) =>
    request<{
      cameraId: string;
      dropped: boolean;
      latencyMs: number;
      overlays: OverlayDetection[];
      eventsEmitted: string[];
      imageBase64: string;
    }>('/api/cameras/fetch-snapshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameraId, snapshotUrl }),
    }),

  // Public Candidate Self-Registration (no auth token required)
  publicParseResume: (fileBase64: string, filename: string, mimeType: string) =>
    request<{
      filename: string;
      sizeBytes: number;
      sha256: string;
      detected: { full_name: string; email: string; phone: string; position_applied: string; skills: string[] };
      caughtPhotoBase64: string | null;
    }>('/api/public/candidates/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileBase64, filename, mimeType }),
    }),
  publicRegisterCandidate: (payload: {
    full_name: string;
    email: string;
    phone: string;
    position_applied: string;
    current_address?: string;
    date_of_birth?: string;
    interview_time?: string;
    resumeBase64?: string;
    resumeFilename?: string;
    resumeMimeType?: string;
    photoBase64?: string;
    supportingDocFilename?: string;
  }) =>
    request<CandidateDto & { photoCaughtFromResume?: boolean; confirmationMessage?: string }>(
      '/api/public/candidates/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  // 4-Step Interview Confirmation & Auto Offer Letter
  listConfirmations: () => request<{ items: CandidateWorkflowDto[] }>('/api/confirmations'),
  confirmInterviewStep: (
    candidateId: string,
    payload: {
      step: 1 | 2 | 3 | 4;
      notes?: string;
      department?: string;
      annual_ctc?: string;
      joining_date?: string;
      work_location?: string;
      reporting_manager?: string;
    }
  ) =>
    request<{ entry: CandidateWorkflowDto; offerAutoCreated: boolean }>(
      `/api/confirmations/${encodeURIComponent(candidateId)}/step`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  sendOfferLetter: (candidateId: string, channel: 'whatsapp' | 'email' | 'sms' = 'whatsapp') =>
    request<{ notification: { id: string; status: string }; offerLetter: OfferLetterDto }>(
      `/api/confirmations/${encodeURIComponent(candidateId)}/send-offer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel }),
      }
    ),

  // Audit & Privacy
  listAuditLogs: () => request<{ items: Array<Record<string, unknown>> }>('/api/audit-logs'),
  purgePrivacy: () => request<{ unknownPurged: number; candidateVectorsPurged: number }>('/api/privacy/purge', { method: 'POST' }),
};
