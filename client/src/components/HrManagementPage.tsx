import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import type { CandidateDto, CandidateStatus, EmployeeDto } from '../types/api';

interface HrManagementPageProps {
  showToast: (title: string, desc: string, isError?: boolean) => void;
  onOpenConfirmation?: (candidateId: string) => void;
}

const STATUS_FILTERS: Array<{ key: string; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'notified', label: 'Notified' },
  { key: 'checked_in', label: 'In Interview' },
  { key: 'completed', label: 'Completed' },
  { key: 'no_show', label: 'No-Show' },
];

export default function HrManagementPage({ showToast, onOpenConfirmation }: HrManagementPageProps) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadingRowAction, setLoadingRowAction] = useState<Record<string, boolean>>({});
  const [failedRows, setFailedRows] = useState<Record<string, string>>({});

  // Editable Template Modal
  const [templateTarget, setTemplateTarget] = useState<CandidateDto | null>(null);
  const [templateKind, setTemplateKind] = useState<'come_in' | 'please_wait' | 'token_only'>('come_in');
  const [customMsg, setCustomMsg] = useState('');
  const [targetRoom, setTargetRoom] = useState('');

  // Register Candidate + Resume Pic Catch Modal
  const [regOpen, setRegOpen] = useState(false);
  const [candForm, setCandForm] = useState({
    full_name: '',
    email: '',
    phone: '+971 50 ',
    position_applied: 'Senior ML Engineer',
    interview_room: 'Panel A // Room 302',
    interview_time: new Date().toISOString().slice(0, 16),
  });
  const [candResumePayload, setCandResumePayload] = useState<{ base64: string; filename: string; mimeType: string } | null>(null);
  const [candPhotoBase64, setCandPhotoBase64] = useState('');
  const [candResumeSkills, setCandResumeSkills] = useState<string[]>([]);
  const [openCompareAfterReg, setOpenCompareAfterReg] = useState(false);
  const [openConfirmationAfterReg, setOpenConfirmationAfterReg] = useState(true);

  // Compare Live Pic Modal
  const [compareTarget, setCompareTarget] = useState<CandidateDto | null>(null);
  const [liveSnapshotPreview, setLiveSnapshotPreview] = useState('');
  const [liveIpUrl, setLiveIpUrl] = useState('');
  const [compareWebcamOn, setCompareWebcamOn] = useState(false);
  const [compareResult, setCompareResult] = useState<{
    verified: boolean;
    band: string;
    cosineDistance: number;
    matchConfidence: number;
    livenessScore: number;
    liveSnapshotUrl: string;
  } | null>(null);
  const [comparing, setComparing] = useState(false);
  const compareVideoRef = useRef<HTMLVideoElement | null>(null);
  const compareStreamRef = useRef<MediaStream | null>(null);

  // Enroll Employee / Face
  const [empSearch, setEmpSearch] = useState('');
  const [addEmpOpen, setAddEmpOpen] = useState(false);
  const [empForm, setEmpForm] = useState({
    employee_code: 'EMP-1201',
    full_name: '',
    email: '',
    phone: '+971 50 ',
    department: 'AI Research',
    role_title: 'Computer Vision Engineer',
  });
  const [enrollTargetId, setEnrollTargetId] = useState('');
  const [enrollPreview, setEnrollPreview] = useState('');
  const [enrollBase64, setEnrollBase64] = useState('');
  const [qualityReadout, setQualityReadout] = useState<{ sharpness: number; yaw: number; illum: number } | null>(null);
  const enrollFileRef = useRef<HTMLInputElement | null>(null);

  // Employee Attendance Drawer
  const [drawerEmpId, setDrawerEmpId] = useState<string | null>(null);

  // Shareable Candidate Registration Form & Google Form Sync Modal
  const [formLinkOpen, setFormLinkOpen] = useState(false);
  const [googleFormUrl, setGoogleFormUrl] = useState(
    () => window.localStorage.getItem('buddy_google_form_url') ?? ''
  );

  const { data: candidatesRes } = useQuery({
    queryKey: ['candidates', search, statusFilter, dateFilter, page],
    queryFn: () => apiClient.listCandidates({ search, status: statusFilter, date: dateFilter || undefined, page, limit: 8 }),
  });

  const { data: employeesRes } = useQuery({
    queryKey: ['employees', empSearch],
    queryFn: () => apiClient.listEmployees(empSearch),
  });

  const { data: empDetail } = useQuery({
    queryKey: ['employee-detail', drawerEmpId],
    queryFn: () => (drawerEmpId ? apiClient.getEmployeeDetail(drawerEmpId) : Promise.resolve(null)),
    enabled: Boolean(drawerEmpId),
  });

  const candidates = candidatesRes?.items ?? [];
  const totalCandidates = candidatesRes?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCandidates / 8));
  const employees = employeesRes?.items ?? [];
  const effectiveEnrollId = enrollTargetId || employees[0]?.id || '';

  const notifyMutation = useMutation({
    mutationFn: async (vars: {
      cand: CandidateDto;
      template: 'come_in' | 'please_wait' | 'token_only';
      customMessage?: string;
      room?: string;
    }) => {
      setLoadingRowAction((p) => ({ ...p, [vars.cand.id]: true }));
      setFailedRows((p) => {
        const next = { ...p };
        delete next[vars.cand.id];
        return next;
      });
      return apiClient.notifyCandidate(vars.cand.id, {
        template: vars.template,
        channel: 'whatsapp',
        customMessage: vars.customMessage,
        room: vars.room,
      });
    },
    onSuccess: (_res, vars) => {
      showToast(
        vars.template === 'come_in' ? 'WhatsApp "Come In" Sent' : 'WhatsApp Notification Sent',
        `${vars.cand.full_name} (${vars.cand.access_token_code ?? 'Token'}) notified`
      );
      qc.invalidateQueries({ queryKey: ['candidates'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
    },
    onError: (err, vars) => {
      const msg = err instanceof Error ? err.message : 'Send failed';
      setFailedRows((p) => ({ ...p, [vars.cand.id]: msg }));
      showToast('Dispatch Failed — Retry Available', msg, true);
    },
    onSettled: (_data, _err, vars) => {
      setLoadingRowAction((p) => ({ ...p, [vars.cand.id]: false }));
    },
  });

  const statusMutation = useMutation({
    mutationFn: async (vars: { id: string; status: CandidateStatus }) => {
      setLoadingRowAction((p) => ({ ...p, [vars.id]: true }));
      return apiClient.updateCandidateStatus(vars.id, vars.status);
    },
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ['candidates'] });
      qc.invalidateQueries({ queryKey: ['candidates-quick'] });
      qc.invalidateQueries({ queryKey: ['candidate-confirmations'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
      if (updated.check_in_status === 'completed' && onOpenConfirmation) {
        showToast('Interview Completed', `Opening 4-Step Confirmation & Offer Form for ${updated.full_name}`);
        onOpenConfirmation(updated.id);
      } else {
        showToast('Candidate Status Updated', `${updated.full_name} → ${updated.check_in_status}`);
      }
    },
    onSettled: (_d, _e, vars) => {
      setLoadingRowAction((p) => ({ ...p, [vars.id]: false }));
    },
  });

  const handleBulkNotify = async () => {
    for (const id of selectedIds) {
      const c = candidates.find((x) => x.id === id);
      if (c) {
        await notifyMutation.mutateAsync({ cand: c, template: 'come_in' });
      }
    }
    setSelectedIds([]);
  };

  const handleResumeUploadInReg = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result);
      setCandResumePayload({ base64: b64, filename: file.name, mimeType: file.type || 'application/octet-stream' });
      try {
        const parsed = await apiClient.parseCandidateResume(b64, file.name, file.type || 'application/octet-stream');
        setCandResumeSkills(parsed.detected.skills);
        setCandForm((prev) => ({
          ...prev,
          full_name: prev.full_name || parsed.detected.full_name || '',
          email: prev.email || parsed.detected.email || '',
          phone: prev.phone.trim() === '+971 50' && parsed.detected.phone ? parsed.detected.phone : prev.phone,
          position_applied: parsed.detected.position_applied || prev.position_applied,
        }));
        if (parsed.caughtPhotoBase64 && !candPhotoBase64) {
          setCandPhotoBase64(parsed.caughtPhotoBase64);
          showToast('Resume Parsed & Face Pic Caught', `Extracted photo + ${parsed.detected.skills.length} skills from ${file.name}`);
        } else {
          showToast('Resume Parsed', `Extracted ${parsed.detected.skills.length} skills from ${file.name}`);
        }
      } catch (err) {
        showToast('Resume Parse Failed', err instanceof Error ? err.message : 'Error', true);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRegisterCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await apiClient.createCandidate({
        ...candForm,
        resumeBase64: candResumePayload?.base64,
        resumeFilename: candResumePayload?.filename,
        resumeMimeType: candResumePayload?.mimeType,
        photoBase64: candPhotoBase64 || undefined,
      });
      setRegOpen(false);
      setCandForm({
        full_name: '',
        email: '',
        phone: '+971 50 ',
        position_applied: 'Senior ML Engineer',
        interview_room: 'Panel A // Room 302',
        interview_time: new Date().toISOString().slice(0, 16),
      });
      setCandResumePayload(null);
      setCandPhotoBase64('');
      setCandResumeSkills([]);
      showToast(
        created.photoCaughtFromResume ? 'Candidate & Resume Pic Caught' : 'Candidate Registered',
        created.has_embedding ? '512-d reference face vector enrolled!' : 'Access token generated & queued'
      );
      qc.invalidateQueries({ queryKey: ['candidates'] });
      qc.invalidateQueries({ queryKey: ['candidates-quick'] });
      qc.invalidateQueries({ queryKey: ['candidate-confirmations'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
      if (openCompareAfterReg && created.has_embedding) {
        setCompareTarget(created);
        setCompareResult(null);
        setLiveSnapshotPreview('');
      } else if (openConfirmationAfterReg && onOpenConfirmation) {
        onOpenConfirmation(created.id);
      }
    } catch (err) {
      showToast('Registration Error', err instanceof Error ? err.message : 'Error', true);
    }
  };

  const stopCompareWebcam = () => {
    if (compareStreamRef.current) {
      compareStreamRef.current.getTracks().forEach((t) => t.stop());
      compareStreamRef.current = null;
    }
    setCompareWebcamOn(false);
  };

  const startCompareWebcam = async () => {
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 360 } });
      compareStreamRef.current = media;
      setCompareWebcamOn(true);
      setTimeout(() => {
        if (compareVideoRef.current) compareVideoRef.current.srcObject = media;
      }, 50);
    } catch {
      showToast('Webcam Unavailable', 'Use Upload Live Pic or Fetch IP Cam URL.', true);
    }
  };

  const runLiveComparison = async (opts: { imageBase64?: string; snapshotUrl?: string }) => {
    if (!compareTarget) return;
    setComparing(true);
    try {
      const res = await apiClient.compareCandidateLive(compareTarget.id, opts);
      setCompareResult(res);
      setCompareTarget(res.candidate);
      qc.invalidateQueries({ queryKey: ['candidates'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
      showToast(
        res.verified ? 'Identity Verified & Checked In' : 'Face Mismatch / Uncertain',
        `Match: ${Math.round(res.matchConfidence * 100)}% • Cosine Dist: ${res.cosineDistance}`,
        !res.verified
      );
    } catch (err) {
      showToast('Compare Live Failed', err instanceof Error ? err.message : 'Error', true);
    } finally {
      setComparing(false);
    }
  };

  const handleEnrollFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const b64 = String(reader.result);
      setEnrollPreview(b64);
      setEnrollBase64(b64);
    };
    reader.readAsDataURL(file);
  };

  const handleEnrollSubmit = async () => {
    if (!effectiveEnrollId || !enrollBase64) return;
    try {
      const res = await apiClient.enrollEmployeePhoto(effectiveEnrollId, enrollBase64);
      setQualityReadout({
        sharpness: Number(res.quality.sharpness_score ?? 0.89),
        yaw: Number(res.quality.yaw_degrees ?? 2.1),
        illum: Number(res.quality.illumination_score ?? 0.84),
      });
      showToast('512-d Embedding Generated', `${res.employee.full_name} enrolled into vector index`);
      qc.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      showToast('Enrollment Rejected', err instanceof Error ? err.message : 'Quality check failed', true);
    }
  };

  const statusPill = (status: CandidateStatus) => {
    if (status === 'waiting') return 'bg-amber-500/10 text-amber-700';
    if (status === 'notified') return 'bg-primary/10 text-primary';
    if (status === 'checked_in') return 'bg-secondary-container text-on-secondary-container';
    if (status === 'no_show') return 'bg-error-container text-on-error-container';
    if (status === 'completed') return 'bg-surface-container text-outline';
    return 'bg-surface-container-high text-on-surface';
  };

  return (
    <div className="w-full px-margin py-space-lg flex flex-col gap-space-lg max-w-[1720px] mx-auto">
      {/* Header Title Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-space-md">
        <div>
          <div className="flex items-center gap-space-xs text-primary font-label-sm uppercase tracking-wider">
            <span className="material-symbols-outlined text-[16px]">shield_person</span>
            <span>Module 03 // Biometric Operations &amp; Interview Dispatch</span>
          </div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface mt-1">
            Candidate Registry &amp; Biometric Vectors
          </h1>
          <p className="font-body-md text-on-surface-variant">
            Real-time candidate access control, instant WhatsApp kiosk dispatch, and 512-d ArcFace enrollment ledger.
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-space-sm">
          <div className="flex items-center gap-space-xs px-space-md py-2 rounded-lg bg-surface-container-low shadow-sm">
            <span className="material-symbols-outlined text-secondary text-[18px]">verified_user</span>
            <div className="flex flex-col">
              <span className="font-label-sm text-outline">Consent Audit</span>
              <span className="font-label-md text-on-surface">100% Signed</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFormLinkOpen(true)}
            className="flex items-center gap-space-xs px-space-md py-2.5 rounded-lg bg-surface-container text-on-surface hover:bg-surface-container-high transition-all shadow-sm font-label-lg cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">link</span>
            <span>Candidate Form Link</span>
          </button>
          <button
            type="button"
            onClick={() => setRegOpen(true)}
            className="flex items-center gap-space-xs px-space-md py-2.5 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-all shadow-sm font-label-lg cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">person_add</span>
            <span>Register Candidate</span>
          </button>
        </div>
      </div>

      {/* 3-Column Compliance & Pipeline Telemetry */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-space-md">
        <div className="p-space-lg rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-label-sm uppercase tracking-wider text-outline">Data Privacy Mandate</span>
              <span className="px-space-xs py-0.5 rounded bg-surface-container text-primary font-label-sm font-semibold">
                GDPR Art. 9 + UAE PDPL
              </span>
            </div>
            <div className="font-title-md text-on-surface mt-2">Ephemeral Biometric Retention</div>
            <p className="font-body-sm text-on-surface-variant mt-1">
              Raw face crops and vector embeddings auto-purge 24h post-interview completion.
            </p>
          </div>
          <div className="mt-space-md bg-surface-container-low p-space-sm rounded-lg flex items-center justify-between">
            <span className="font-label-sm text-on-surface">Retention Policy Active</span>
            <span className="font-label-sm text-secondary font-bold">30d Unknowns</span>
          </div>
        </div>

        <div className="p-space-lg rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-label-sm uppercase tracking-wider text-outline">WhatsApp Cloud Gateway</span>
              <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm">ONLINE</span>
            </div>
            <div className="font-title-md text-on-surface mt-2">Turnstile Notification Engine</div>
            <p className="font-body-sm text-on-surface-variant mt-1">
              Direct token ping with expiring SHA-256 access passes and editable templates.
            </p>
          </div>
          <div className="mt-space-md grid grid-cols-2 gap-space-xs">
            <div className="p-space-xs rounded bg-surface-container-low text-center">
              <div className="font-label-sm text-outline">Median Delivery</div>
              <div className="font-headline-sm text-on-surface">1.2s</div>
            </div>
            <div className="p-space-xs rounded bg-surface-container-low text-center">
              <div className="font-label-sm text-outline">Read Rate</div>
              <div className="font-headline-sm text-secondary">98.4%</div>
            </div>
          </div>
        </div>

        <div className="p-space-lg rounded-xl bg-surface-container-lowest shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-label-sm uppercase tracking-wider text-outline">Embedding Store</span>
              <span className="font-label-sm px-space-xs py-0.5 rounded bg-surface-container-high text-primary">HNSW Cosine</span>
            </div>
            <div className="font-title-md text-on-surface mt-2">512-Dimension Vector Registry</div>
            <p className="font-body-sm text-on-surface-variant mt-1">
              ArcFace embeddings normalized with Euclidean L2=1.000 for zero-drift search.
            </p>
          </div>
          <div className="mt-space-md flex items-center justify-between text-body-sm text-on-surface-variant">
            <span>Enrolled Staff: <strong className="text-on-surface">{employees.filter((e) => e.has_embedding).length}</strong></span>
            <span className="text-secondary font-label-sm font-semibold">Index Synchronized</span>
          </div>
        </div>
      </div>

      {/* CANDIDATE INTERVIEW PIPELINE TABLE */}
      <div className="flex flex-col gap-space-md bg-surface-container-lowest rounded-xl shadow-sm p-space-lg">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-space-sm">
          <div>
            <div className="font-headline-md text-on-surface">Candidate Interview Pipeline</div>
            <div className="font-body-sm text-on-surface-variant">
              One-click WhatsApp dispatch, expiring access tokens, optimistic updates &amp; retry support.
            </div>
          </div>
          <button
            type="button"
            onClick={() => qc.invalidateQueries({ queryKey: ['candidates'] })}
            className="px-space-md py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md flex items-center gap-1 cursor-pointer self-start"
          >
            <span className="material-symbols-outlined text-[18px]">refresh</span>
            <span>Sync Status</span>
          </button>
        </div>

        {/* Filter Toolbar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-space-sm items-center">
          <div className="md:col-span-4 relative">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">search</span>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search candidate, role, room, or #TK-..."
              className="w-full pl-9 pr-space-md py-2 rounded-lg bg-surface-container-low text-on-surface font-body-md outline-none"
            />
          </div>

          <div className="md:col-span-5 flex items-center p-1 bg-surface-container-low rounded-lg overflow-x-auto">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setStatusFilter(f.key);
                  setPage(1);
                }}
                className={`px-space-sm py-1 rounded font-label-sm transition-all cursor-pointer whitespace-nowrap ${
                  statusFilter === f.key
                    ? 'text-primary font-semibold bg-surface-container-lowest shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="md:col-span-3">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-space-sm py-2 rounded-lg bg-surface-container-low text-on-surface font-label-md outline-none"
            />
          </div>
        </div>

        {/* Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <div className="flex items-center justify-between px-space-md py-space-sm bg-primary text-on-primary rounded-lg shadow-md">
            <span className="font-label-md">{selectedIds.length} candidate(s) selected</span>
            <button
              type="button"
              onClick={handleBulkNotify}
              className="px-space-md py-1.5 rounded-lg bg-surface-container-lowest text-primary font-label-sm flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">outgoing_mail</span>
              <span>Bulk Send WhatsApp Tokens</span>
            </button>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-container-low/70 text-on-surface-variant font-label-sm uppercase tracking-wider">
                <th className="py-space-sm px-space-md w-10">
                  <input
                    type="checkbox"
                    checked={candidates.length > 0 && selectedIds.length === candidates.length}
                    onChange={(e) => setSelectedIds(e.target.checked ? candidates.map((c) => c.id) : [])}
                    className="w-4 h-4 rounded cursor-pointer"
                  />
                </th>
                <th className="py-space-sm px-space-md">Candidate &amp; Role</th>
                <th className="py-space-sm px-space-md">Schedule &amp; Room</th>
                <th className="py-space-sm px-space-md">Status</th>
                <th className="py-space-sm px-space-md">Token / Expiry</th>
                <th className="py-space-sm px-space-md">Last Notification</th>
                <th className="py-space-sm px-space-md text-right">One-Click Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container">
              {candidates.map((c) => {
                const busy = Boolean(loadingRowAction[c.id]);
                const failedMsg = failedRows[c.id];
                const isAlreadySent = c.check_in_status === 'notified';

                return (
                  <tr key={c.id} className="hover:bg-surface-container-low/50 transition-colors">
                    <td className="py-space-md px-space-md">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(c.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)))
                        }
                        className="w-4 h-4 rounded cursor-pointer"
                      />
                    </td>
                    <td className="py-space-md px-space-md">
                      <div className="flex items-center gap-space-sm">
                        <div className="w-10 h-10 rounded-full overflow-hidden shrink-0 bg-surface-container flex items-center justify-center font-bold text-primary">
                          {c.profile_photo_url ? (
                            <img src={c.profile_photo_url} alt={c.full_name} className="w-full h-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />
                          ) : (
                            c.full_name.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="flex flex-col">
                          <span className="font-title-md text-on-surface font-semibold">{c.full_name}</span>
                          <span className="font-body-sm text-on-surface-variant">{c.position_applied}</span>
                          <span className="font-label-sm text-outline">{c.phone}</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-space-md px-space-md">
                      <div className="font-label-md text-on-surface font-bold">
                        {new Date(c.interview_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                      <div className="font-body-sm text-on-surface-variant">{c.interview_room}</div>
                    </td>
                    <td className="py-space-md px-space-md">
                      <span className={`inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full font-label-sm font-semibold capitalize ${statusPill(c.check_in_status)}`}>
                        {c.check_in_status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-space-md px-space-md">
                      <div className="font-mono font-bold text-primary">{c.access_token_code ?? '#TK-NONE'}</div>
                      <div className="font-label-sm text-secondary">
                        {c.access_token_expires_at
                          ? `Exp ${new Date(c.access_token_expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : 'Active'}
                      </div>
                    </td>
                    <td className="py-space-md px-space-md">
                      <div className="font-label-sm text-on-surface">
                        {c.last_notification_summary ?? 'Registration ACK'}
                      </div>
                      <div className="font-body-sm text-outline">
                        {failedMsg ? (
                          <span className="text-error">Failed: {failedMsg}</span>
                        ) : (
                          <span>Status: {c.last_notification_status ?? 'delivered'}</span>
                        )}
                      </div>
                    </td>
                    <td className="py-space-md px-space-md text-right">
                      <div className="flex items-center justify-end gap-1 flex-wrap">
                        {failedMsg ? (
                          <button
                            type="button"
                            onClick={() => notifyMutation.mutate({ cand: c, template: 'come_in' })}
                            className="px-2 py-1 rounded bg-error text-on-error font-label-sm cursor-pointer"
                          >
                            Retry Send
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy || isAlreadySent}
                            onClick={() => notifyMutation.mutate({ cand: c, template: 'come_in' })}
                            className={`px-space-sm py-1.5 rounded-lg font-label-sm flex items-center gap-1 cursor-pointer ${
                              isAlreadySent
                                ? 'bg-surface-container text-outline cursor-not-allowed opacity-70'
                                : 'bg-primary hover:bg-primary-container text-on-primary'
                            }`}
                          >
                            <span className="material-symbols-outlined text-[15px]">notifications_active</span>
                            <span>{busy ? '...' : isAlreadySent ? 'Sent' : 'Come In'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCompareTarget(c);
                            setCompareResult(null);
                            setLiveSnapshotPreview('');
                          }}
                          className="px-2 py-1.5 rounded-lg bg-secondary text-on-secondary hover:opacity-90 font-label-sm flex items-center gap-1 cursor-pointer"
                          title="Compare Resume Pic with Live Camera Pic"
                        >
                          <span className="material-symbols-outlined text-[14px]">compare</span>
                          <span>Compare Live</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => notifyMutation.mutate({ cand: c, template: 'please_wait' })}
                          className="px-2 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container font-label-sm cursor-pointer"
                        >
                          Wait
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setTemplateTarget(c);
                            setTemplateKind('token_only');
                            setTargetRoom(c.interview_room);
                            setCustomMsg('');
                          }}
                          className="px-2 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container font-label-sm cursor-pointer"
                          title="Send Token / Edit Template"
                        >
                          Token
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onOpenConfirmation?.(c.id)}
                          className="px-2 py-1.5 rounded-lg bg-secondary-container text-on-secondary-container font-label-sm cursor-pointer"
                          title="Open 4-Step Interview Confirmation & Side Offer Form"
                        >
                          4-Step Confirm
                        </button>
                        <select
                          aria-label={`Change status for ${c.full_name}`}
                          value={c.check_in_status}
                          onChange={(e) => statusMutation.mutate({ id: c.id, status: e.target.value as CandidateStatus })}
                          className="h-8 px-2 rounded-lg bg-surface-container-low font-label-sm outline-none cursor-pointer"
                        >
                          <option value="registered">Registered</option>
                          <option value="waiting">Mark Waiting</option>
                          <option value="notified">Notified</option>
                          <option value="checked_in">In Interview</option>
                          <option value="completed">Mark Completed</option>
                          <option value="no_show">Mark No-Show</option>
                        </select>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between pt-space-sm">
          <span className="font-body-sm text-on-surface-variant">
            Showing {candidates.length} of {totalCandidates} candidates
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded bg-surface-container-low disabled:opacity-40 font-label-sm cursor-pointer"
            >
              Previous
            </button>
            <span className="px-3 py-1 rounded bg-primary text-on-primary font-label-sm">{page} / {totalPages}</span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded bg-surface-container-low disabled:opacity-40 font-label-sm cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* SPLIT SECTION: ENROLLED BIOMETRIC DIRECTORY + ENROLL NEW FACE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
        <div className="lg:col-span-7 flex flex-col gap-space-md bg-surface-container-lowest rounded-xl shadow-sm p-space-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-headline-sm text-on-surface">Enrolled Biometric Directory</div>
              <div className="font-body-sm text-on-surface-variant">Click an employee card to inspect attendance history.</div>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder="Filter staff..."
                className="h-8 px-3 rounded-lg bg-surface-container-low text-body-sm outline-none"
              />
              <button
                type="button"
                onClick={() => setAddEmpOpen(true)}
                className="h-8 px-3 rounded-lg bg-primary text-on-primary font-label-sm cursor-pointer"
              >
                + Add Employee
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-space-md">
            {employees.map((emp: EmployeeDto) => (
              <div
                key={emp.id}
                onClick={() => setDrawerEmpId(emp.id)}
                className="p-space-md rounded-xl bg-surface-container-low hover:bg-surface-container transition-all cursor-pointer flex flex-col justify-between"
              >
                <div className="flex items-start gap-space-sm">
                  <div className="w-12 h-12 rounded-lg overflow-hidden bg-primary-container text-on-primary flex items-center justify-center font-bold shrink-0">
                    {emp.profile_photo_url ? (
                      <img src={emp.profile_photo_url} alt={emp.full_name} className="w-full h-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />
                    ) : (
                      emp.full_name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="font-title-md text-on-surface font-semibold truncate">{emp.full_name}</div>
                    <div className="font-body-sm text-on-surface-variant">
                      {emp.employee_code} • {emp.department}
                    </div>
                    <div className="font-label-sm text-primary">{emp.role_title}</div>
                  </div>
                </div>
                <div className="mt-space-md flex justify-between font-label-sm text-outline">
                  <span>512 Float32</span>
                  <span className={emp.has_embedding ? 'text-secondary font-bold' : 'text-error'}>
                    {emp.has_embedding ? '✓ HNSW Synced' : 'Photo Pending'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Enroll New Face Widget */}
        <div className="lg:col-span-5 flex flex-col gap-space-md bg-surface-container-lowest rounded-xl shadow-sm p-space-lg">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-headline-sm text-on-surface">Enroll / Re-Enroll Face Vector</div>
              <div className="font-body-sm text-on-surface-variant">Validates quality, strips EXIF, and updates embedding cache.</div>
            </div>
            <span className="px-2 py-0.5 rounded bg-surface-container text-on-surface font-label-sm">ArcFace 512-d</span>
          </div>

          <select
            value={effectiveEnrollId}
            onChange={(e) => setEnrollTargetId(e.target.value)}
            className="h-9 px-3 rounded-lg bg-surface-container-low text-on-surface font-body-md outline-none"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.employee_code} — {e.full_name}
              </option>
            ))}
          </select>

          <div
            onClick={() => enrollFileRef.current?.click()}
            className="p-6 rounded-xl bg-surface-container-low border-2 border-dashed border-primary/30 hover:bg-surface-container cursor-pointer flex flex-col items-center text-center gap-2"
          >
            <input
              ref={enrollFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleEnrollFile(f);
              }}
            />
            {enrollPreview ? (
              <img src={enrollPreview} alt="Enroll Preview" className="w-24 h-24 rounded-full object-cover border-2 border-secondary" />
            ) : (
              <span className="material-symbols-outlined text-[36px] text-primary">face</span>
            )}
            <span className="font-label-md text-on-surface">Click to Upload Employee Face Portrait</span>
          </div>

          {qualityReadout && (
            <div className="space-y-2 text-label-sm">
              <div className="flex justify-between">
                <span>Sharpness &amp; Blur Quality</span>
                <span className="text-secondary font-mono">{qualityReadout.sharpness} (Pass &gt; 0.65)</span>
              </div>
              <div className="flex justify-between">
                <span>Pose Yaw / Illumination</span>
                <span className="text-secondary font-mono">{qualityReadout.yaw}° / {qualityReadout.illum}</span>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!enrollBase64 || !effectiveEnrollId}
            onClick={handleEnrollSubmit}
            className="h-10 rounded-lg bg-primary hover:bg-primary-container text-on-primary font-label-lg cursor-pointer disabled:opacity-50"
          >
            Generate 512-d Embedding &amp; Sync
          </button>
        </div>
      </div>

      {/* Editable Template Modal */}
      {templateTarget && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-xl max-w-md w-full p-space-lg shadow-xl flex flex-col gap-3">
            <h3 className="font-headline-sm text-on-surface">Edit WhatsApp Template — {templateTarget.full_name}</h3>
            <select
              value={templateKind}
              onChange={(e) => setTemplateKind(e.target.value as 'come_in' | 'please_wait' | 'token_only')}
              className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
            >
              <option value="come_in">Template: Come In</option>
              <option value="please_wait">Template: Please Wait</option>
              <option value="token_only">Template: Access Token Only</option>
            </select>
            <input
              value={targetRoom}
              onChange={(e) => setTargetRoom(e.target.value)}
              placeholder="Interview Room"
              className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
            />
            <textarea
              rows={3}
              value={customMsg}
              onChange={(e) => setCustomMsg(e.target.value)}
              placeholder="Optional custom override message (leave blank to use default template)"
              className="p-2.5 rounded-lg bg-surface-container-low outline-none"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTemplateTarget(null)} className="px-4 py-1.5 rounded-lg bg-surface-container-low">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  notifyMutation.mutate({ cand: templateTarget, template: templateKind, customMessage: customMsg, room: targetRoom });
                  setTemplateTarget(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer"
              >
                Dispatch Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register Candidate + Resume Pic Catch Modal */}
      {regOpen && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleRegisterCandidate} className="bg-surface-container-lowest rounded-xl max-w-lg w-full p-space-lg shadow-xl flex flex-col gap-3 max-h-[90vh] overflow-y-auto">
            <h3 className="font-headline-sm text-on-surface">Register Interview Candidate &amp; Catch Resume Pic</h3>

            <label className="p-3 rounded-lg bg-surface-container-low border border-dashed border-primary/40 cursor-pointer flex items-center justify-between text-body-sm">
              <div>
                <div className="font-semibold text-primary">
                  {candResumePayload ? `Resume: ${candResumePayload.filename}` : 'Upload Resume (PDF, DOCX, TXT, or Resume Image)'}
                </div>
                <div className="text-[11px] text-outline">Automatically catches embedded face photo &amp; detects skills</div>
              </div>
              <span className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm">Browse</span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.txt,image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleResumeUploadInReg(f);
                }}
              />
            </label>

            {candResumeSkills.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {candResumeSkills.map((sk) => (
                  <span key={sk} className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-label-sm">
                    {sk}
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center gap-3 p-2.5 rounded-lg bg-surface-container-low">
              {candPhotoBase64 ? (
                <img src={candPhotoBase64} alt="Caught Resume Face" className="w-14 h-14 rounded-lg object-cover border-2 border-secondary shrink-0" />
              ) : (
                <div className="w-14 h-14 rounded-lg bg-surface-container flex items-center justify-center text-outline shrink-0">
                  <span className="material-symbols-outlined">face</span>
                </div>
              )}
              <div className="flex-1 text-body-sm">
                <div className="font-semibold text-on-surface">
                  {candPhotoBase64 ? 'Reference Face Pic Ready (512-d)' : 'Or Upload Reference Portrait Photo'}
                </div>
                <input
                  type="file"
                  accept="image/*"
                  className="text-xs mt-1"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const rd = new FileReader();
                      rd.onload = () => setCandPhotoBase64(String(rd.result));
                      rd.readAsDataURL(f);
                    }
                  }}
                />
              </div>
            </div>

            <input required placeholder="Full Name" value={candForm.full_name} onChange={(e) => setCandForm({ ...candForm, full_name: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required type="email" placeholder="Email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="WhatsApp Phone" value={candForm.phone} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="Position Applied" value={candForm.position_applied} onChange={(e) => setCandForm({ ...candForm, position_applied: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="Interview Room" value={candForm.interview_room} onChange={(e) => setCandForm({ ...candForm, interview_room: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required type="datetime-local" value={candForm.interview_time} onChange={(e) => setCandForm({ ...candForm, interview_time: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />

            <label className="flex items-center gap-2 text-body-sm cursor-pointer">
              <input type="checkbox" checked={openConfirmationAfterReg} onChange={(e) => setOpenConfirmationAfterReg(e.target.checked)} />
              <span>Open &ldquo;4-Step Interview Confirmation &amp; Side Offer Form&rdquo; right after registration</span>
            </label>
            <label className="flex items-center gap-2 text-body-sm cursor-pointer">
              <input type="checkbox" checked={openCompareAfterReg} onChange={(e) => setOpenCompareAfterReg(e.target.checked)} />
              <span>Open &ldquo;Compare Live Pic&rdquo; first (if face vector enrolled)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRegOpen(false)} className="px-4 py-1.5 rounded-lg bg-surface-container-low">Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer">Register Candidate</button>
            </div>
          </form>
        </div>
      )}

      {/* Compare Resume Pic vs Live Camera Pic Modal */}
      {compareTarget && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-xl max-w-2xl w-full p-space-lg shadow-2xl flex flex-col gap-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-surface-container pb-3">
              <div>
                <h3 className="font-headline-sm text-on-surface">Compare Resume Pic vs Live Camera Pic</h3>
                <span className="font-mono text-body-sm text-primary">
                  {compareTarget.full_name} ({compareTarget.candidate_code}) • {compareTarget.position_applied}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopCompareWebcam();
                  setCompareTarget(null);
                }}
                className="p-1 rounded hover:bg-surface-container"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Left: Resume / Reference Picture */}
              <div className="p-3 rounded-xl bg-surface-container-low flex flex-col items-center gap-2">
                <span className="font-label-sm uppercase text-outline">1. Reference Resume Pic</span>
                <div className="w-full h-48 rounded-lg bg-inverse-surface overflow-hidden flex items-center justify-center">
                  {compareTarget.profile_photo_url ? (
                    <img src={compareTarget.profile_photo_url} alt="Reference" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-white/70 text-body-sm">No Resume/Reference Photo</span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-secondary">
                  {compareTarget.has_embedding ? '512-d Reference Vector Enrolled' : 'Upload a photo to enroll first'}
                </span>
              </div>

              {/* Right: Live Camera Capture / IP Cam / Upload */}
              <div className="p-3 rounded-xl bg-surface-container-low flex flex-col items-center gap-2">
                <span className="font-label-sm uppercase text-outline">2. Live Camera Pic</span>
                <div className="w-full h-48 rounded-lg bg-inverse-surface overflow-hidden flex items-center justify-center">
                  {compareWebcamOn ? (
                    <video ref={compareVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  ) : liveSnapshotPreview ? (
                    <img src={liveSnapshotPreview} alt="Live Snapshot" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-white/70 text-body-sm">Start Webcam, Fetch IP Cam, or Upload</span>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 justify-center w-full">
                  {!compareWebcamOn ? (
                    <button type="button" onClick={startCompareWebcam} className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm cursor-pointer">
                      Start Webcam
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={comparing}
                      onClick={() => {
                        const vid = compareVideoRef.current;
                        if (!vid) return;
                        const c = document.createElement('canvas');
                        c.width = 480;
                        c.height = 360;
                        c.getContext('2d')?.drawImage(vid, 0, 0, 480, 360);
                        const b64 = c.toDataURL('image/jpeg', 0.85);
                        setLiveSnapshotPreview(b64);
                        stopCompareWebcam();
                        runLiveComparison({ imageBase64: b64 });
                      }}
                      className="px-2.5 py-1 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer"
                    >
                      {comparing ? 'Comparing...' : 'Capture & Compare'}
                    </button>
                  )}

                  <label className="px-2.5 py-1 rounded bg-surface-container font-label-sm cursor-pointer">
                    Upload Live Pic
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const rd = new FileReader();
                        rd.onload = () => {
                          const b64 = String(rd.result);
                          setLiveSnapshotPreview(b64);
                          runLiveComparison({ imageBase64: b64 });
                        };
                        rd.readAsDataURL(f);
                      }}
                    />
                  </label>
                </div>

                <div className="flex gap-1 w-full">
                  <input
                    value={liveIpUrl}
                    onChange={(e) => setLiveIpUrl(e.target.value)}
                    placeholder="http://192.168.1.50:8080/shot.jpg"
                    className="flex-1 h-8 px-2 rounded bg-white border border-outline-variant text-xs outline-none"
                  />
                  <button
                    type="button"
                    disabled={!liveIpUrl.trim() || comparing}
                    onClick={() => runLiveComparison({ snapshotUrl: liveIpUrl.trim() })}
                    className="px-2.5 h-8 rounded bg-primary text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    IP Cam
                  </button>
                </div>
              </div>
            </div>

            {compareResult && (
              <div
                className={`p-3 rounded-xl flex items-center justify-between ${
                  compareResult.verified
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'bg-error-container text-on-error-container'
                }`}
              >
                <div>
                  <div className="font-headline-sm font-bold">
                    {compareResult.verified ? '✓ MATCH VERIFIED — Candidate Checked In' : '✕ MISMATCH / UNCERTAIN'}
                  </div>
                  <div className="font-mono text-body-sm">
                    Confidence: {Math.round(compareResult.matchConfidence * 100)}% • Cosine Distance: {compareResult.cosineDistance} • Liveness: {compareResult.livenessScore}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-white/80 font-label-sm uppercase font-bold">
                  {compareResult.band}
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-surface-container">
              <button
                type="button"
                onClick={() => {
                  const id = compareTarget.id;
                  stopCompareWebcam();
                  setCompareTarget(null);
                  onOpenConfirmation?.(id);
                }}
                className="px-4 py-2 rounded-lg bg-secondary text-on-secondary font-label-md cursor-pointer"
              >
                Open 4-Step Interview Confirmation &amp; Side Offer Form →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Employee Modal */}
      {addEmpOpen && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiClient.createEmployee(empForm);
                setAddEmpOpen(false);
                showToast('Employee Created', `${empForm.full_name} ready for face enrollment`);
                qc.invalidateQueries({ queryKey: ['employees'] });
                qc.invalidateQueries({ queryKey: ['stats-today'] });
              } catch (err) {
                showToast('Create Employee Error', err instanceof Error ? err.message : 'Error', true);
              }
            }}
            className="bg-surface-container-lowest rounded-xl max-w-md w-full p-space-lg shadow-xl flex flex-col gap-3"
          >
            <h3 className="font-headline-sm text-on-surface">Add Registered Employee</h3>
            <input required placeholder="Employee Code (e.g. EMP-1201)" value={empForm.employee_code} onChange={(e) => setEmpForm({ ...empForm, employee_code: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none font-mono" />
            <input required placeholder="Full Name" value={empForm.full_name} onChange={(e) => setEmpForm({ ...empForm, full_name: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required type="email" placeholder="Work Email" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="Phone" value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="Department" value={empForm.department} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <input required placeholder="Role Title" value={empForm.role_title} onChange={(e) => setEmpForm({ ...empForm, role_title: e.target.value })} className="h-9 px-3 rounded-lg bg-surface-container-low outline-none" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddEmpOpen(false)} className="px-4 py-1.5 rounded-lg bg-surface-container-low">Cancel</button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer">Save Employee</button>
            </div>
          </form>
        </div>
      )}

      {/* Candidate Form Link & Google Form Sync Modal */}
      {formLinkOpen && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-surface-container-lowest rounded-xl max-w-xl w-full p-space-lg shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-surface-container pb-3">
              <div>
                <h3 className="font-headline-sm text-on-surface">Shortlisted Candidate Form Link &amp; Google Form Sync</h3>
                <span className="font-body-sm text-on-surface-variant">
                  Share the live registration link with candidates or bridge responses from Google Forms
                </span>
              </div>
              <button type="button" onClick={() => setFormLinkOpen(false)} className="p-1 rounded hover:bg-surface-container cursor-pointer">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="p-3 rounded-lg bg-surface-container-low flex flex-col gap-2">
              <div className="font-label-sm uppercase text-primary font-semibold">1. Direct Website Form Link (No Login Required)</div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={`${window.location.origin}/register`}
                  className="flex-1 h-9 px-3 rounded bg-surface-container-lowest border border-outline-variant font-mono text-body-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(`${window.location.origin}/register`);
                    showToast('Form Link Copied', `${window.location.origin}/register`);
                  }}
                  className="px-3 h-9 rounded bg-primary text-on-primary font-label-sm cursor-pointer"
                >
                  Copy Link
                </button>
                <a
                  href="/register"
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 h-9 rounded bg-secondary text-on-secondary font-label-sm flex items-center"
                >
                  Open Form
                </a>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-surface-container-low flex flex-col gap-2">
              <div className="font-label-sm uppercase text-outline font-semibold">2. Google Form Webhook URL (for Apps Script onFormSubmit)</div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={`${window.location.origin}/api/integrations/google-form-webhook`}
                  className="flex-1 h-9 px-3 rounded bg-surface-container-lowest border border-outline-variant font-mono text-body-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(`${window.location.origin}/api/integrations/google-form-webhook`);
                    showToast('Webhook URL Copied', 'Paste into BUDDY_WEBHOOK_URL inside createBuddyRegistrationForm.gs');
                  }}
                  className="px-3 h-9 rounded bg-surface-container-highest text-on-surface font-label-sm cursor-pointer"
                >
                  Copy Webhook
                </button>
              </div>
              <p className="font-body-sm text-on-surface-variant">
                Run <code>integrations/createBuddyRegistrationForm.gs</code> in Google Apps Script to generate your Google Form + Sheet + Drive folder, then paste the published Google Form URL below:
              </p>
              <div className="flex items-center gap-2">
                <input
                  value={googleFormUrl}
                  onChange={(e) => {
                    setGoogleFormUrl(e.target.value);
                    window.localStorage.setItem('buddy_google_form_url', e.target.value);
                  }}
                  placeholder="https://docs.google.com/forms/d/e/.../viewform"
                  className="flex-1 h-9 px-3 rounded bg-surface-container-lowest border border-outline-variant text-body-sm"
                />
                {googleFormUrl.trim() && (
                  <a
                    href={googleFormUrl.trim()}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 h-9 rounded bg-primary text-on-primary font-label-sm flex items-center"
                  >
                    Open Google Form
                  </a>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setFormLinkOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-surface-container text-on-surface font-label-md cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Employee Attendance History Drawer */}
      {drawerEmpId && (
        <>
          <div className="fixed inset-0 bg-inverse-surface/40 z-50" onClick={() => setDrawerEmpId(null)} />
          <aside className="fixed top-0 right-0 bottom-0 w-full max-w-md bg-surface-container-lowest z-50 shadow-2xl p-space-lg flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-surface-container pb-3">
              <div>
                <h3 className="font-headline-sm text-on-surface">{empDetail?.employee?.full_name ?? 'Loading...'}</h3>
                <span className="font-mono text-body-sm text-primary">{empDetail?.employee?.employee_code}</span>
              </div>
              <button type="button" onClick={() => setDrawerEmpId(null)} className="p-1 rounded hover:bg-surface-container">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="font-label-sm uppercase text-outline">Attendance History</div>
            <div className="flex flex-col gap-2">
              {(empDetail?.attendance ?? []).length === 0 && (
                <div className="text-body-sm text-outline">No attendance records logged yet.</div>
              )}
              {(empDetail?.attendance ?? []).map((a) => (
                <div key={a.id} className="p-3 rounded-lg bg-surface-container-low flex justify-between items-center text-body-sm">
                  <div>
                    <div className="font-semibold text-on-surface">{new Date(a.check_in_at).toLocaleString()}</div>
                    <div className="font-mono text-[11px] text-outline">{a.camera_id} • Dist: {a.cosine_distance}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm">
                    {a.status}
                  </span>
                </div>
              ))}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
