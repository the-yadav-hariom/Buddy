import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import type { CandidateWorkflowDto } from '../types/api';

interface InterviewConfirmationPageProps {
  showToast: (title: string, desc: string, isError?: boolean) => void;
  initialCandidateId?: string;
}

function stepCount(wf: CandidateWorkflowDto): number {
  const c = wf.confirmation;
  return [c.step1_confirmed_at, c.step2_confirmed_at, c.step3_confirmed_at, c.step4_confirmed_at].filter(Boolean).length;
}

export default function InterviewConfirmationPage({ showToast, initialCandidateId }: InterviewConfirmationPageProps) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [viewFilter, setViewFilter] = useState<'all' | 'completed' | 'offer_ready'>('all');
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>(initialCandidateId ?? '');
  const [busyStep, setBusyStep] = useState<number | null>(null);
  const [startingInterview, setStartingInterview] = useState(false);
  const [attachingResume, setAttachingResume] = useState(false);
  const [showResumePreview, setShowResumePreview] = useState(false);
  const [submittingFinalForm, setSubmittingFinalForm] = useState(false);
  const [sendingOffer, setSendingOffer] = useState(false);

  const [step1Notes, setStep1Notes] = useState('Biometric portrait & ID/resume documents verified');
  const [step2Notes, setStep2Notes] = useState('Technical panel interview cleared with strong score');
  const [step3Notes, setStep3Notes] = useState('Compensation, joining date & department terms agreed');
  const [step4Notes, setStep4Notes] = useState('Final management approval granted');

  const [department, setDepartment] = useState('Engineering');
  const [annualCtc, setAnnualCtc] = useState('INR 12,00,000 per annum');
  const [joiningDate, setJoiningDate] = useState(() => new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString().slice(0, 10));
  const [workLocation, setWorkLocation] = useState('Hybrid // HQ');
  const [reportingManager, setReportingManager] = useState('Engineering Director');

  useEffect(() => {
    if (initialCandidateId) {
      setSelectedCandidateId(initialCandidateId);
      setShowResumePreview(false);
    }
  }, [initialCandidateId]);

  const { data: workflowsRes, isLoading, isError, error } = useQuery({
    queryKey: ['candidate-confirmations'],
    queryFn: () => apiClient.listConfirmations(),
    refetchOnMount: 'always',
  });

  const workflows = workflowsRes?.items ?? [];
  const filtered = workflows.filter((w) => {
    if (viewFilter === 'completed' && w.candidate.check_in_status !== 'completed') return false;
    if (viewFilter === 'offer_ready' && !w.offerLetter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      w.candidate.full_name.toLowerCase().includes(q) ||
      w.candidate.candidate_code.toLowerCase().includes(q) ||
      w.candidate.email.toLowerCase().includes(q) ||
      w.candidate.phone.toLowerCase().includes(q) ||
      w.candidate.position_applied.toLowerCase().includes(q)
    );
  });

  const activeWorkflow =
    workflows.find((w) => w.candidate.id === selectedCandidateId) ??
    filtered.find((w) => w.candidate.check_in_status === 'completed') ??
    filtered[0] ??
    workflows[0] ??
    null;

  useEffect(() => {
    if (!activeWorkflow) return;
    setDepartment(activeWorkflow.confirmation.department || 'Engineering');
    setAnnualCtc(activeWorkflow.confirmation.annual_ctc || 'INR 12,00,000 per annum');
    setJoiningDate(
      activeWorkflow.confirmation.joining_date || new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString().slice(0, 10)
    );
    setWorkLocation(activeWorkflow.confirmation.work_location || 'Hybrid // HQ');
    setReportingManager(activeWorkflow.confirmation.reporting_manager || 'Engineering Director');
    if (activeWorkflow.confirmation.step1_notes) setStep1Notes(activeWorkflow.confirmation.step1_notes);
    if (activeWorkflow.confirmation.step2_notes) setStep2Notes(activeWorkflow.confirmation.step2_notes);
    if (activeWorkflow.confirmation.step3_notes) setStep3Notes(activeWorkflow.confirmation.step3_notes);
    if (activeWorkflow.confirmation.step4_notes) setStep4Notes(activeWorkflow.confirmation.step4_notes);
  }, [activeWorkflow?.candidate.id]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['candidate-confirmations'] });
    qc.invalidateQueries({ queryKey: ['candidates'] });
    qc.invalidateQueries({ queryKey: ['candidates-quick'] });
    qc.invalidateQueries({ queryKey: ['stats-today'] });
  };

  const handleStartInterview = async () => {
    if (!activeWorkflow) return;
    setStartingInterview(true);
    try {
      await apiClient.updateCandidateStatus(activeWorkflow.candidate.id, 'checked_in');
      invalidateAll();
      showToast(
        'Interview Started',
        `${activeWorkflow.candidate.full_name} marked In Interview (${activeWorkflow.candidate.interview_room})`
      );
    } catch (err) {
      showToast('Start Interview Failed', err instanceof Error ? err.message : 'Unable to start interview', true);
    } finally {
      setStartingInterview(false);
    }
  };

  const handleAttachResume = (file: File) => {
    if (!activeWorkflow) return;
    setAttachingResume(true);
    const rd = new FileReader();
    rd.onload = async () => {
      try {
        const res = await apiClient.attachCandidateResume(activeWorkflow.candidate.id, {
          fileBase64: String(rd.result),
          filename: file.name,
          mimeType: file.type || 'application/pdf',
        });
        invalidateAll();
        setShowResumePreview(true);
        showToast(
          'Resume Attached & Parsed',
          `${file.name} (${res.detectedSkills.length} skills extracted)`
        );
      } catch (err) {
        showToast('Resume Upload Failed', err instanceof Error ? err.message : 'Error', true);
      } finally {
        setAttachingResume(false);
      }
    };
    rd.readAsDataURL(file);
  };

  const handleConfirmStep = async (step: 1 | 2 | 3 | 4) => {
    if (!activeWorkflow) return;
    setBusyStep(step);
    const notesMap = { 1: step1Notes, 2: step2Notes, 3: step3Notes, 4: step4Notes };
    try {
      const res = await apiClient.confirmInterviewStep(activeWorkflow.candidate.id, {
        step,
        notes: notesMap[step],
        department,
        annual_ctc: annualCtc,
        joining_date: joiningDate,
        work_location: workLocation,
        reporting_manager: reportingManager,
      });
      invalidateAll();
      if (res.offerAutoCreated && res.entry.offerLetter) {
        showToast(
          '4/4 Confirmed — Offer Letter Auto-Created!',
          `${res.entry.offerLetter.offer_code} generated for ${res.entry.candidate.full_name}`
        );
      } else {
        showToast(`Step ${step} Confirmed`, `${activeWorkflow.candidate.full_name} confirmed at Step ${step}/4`);
      }
    } catch (err) {
      showToast('Confirmation Failed', err instanceof Error ? err.message : 'Unable to confirm step', true);
    } finally {
      setBusyStep(null);
    }
  };

  const handleFinalSideFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkflow) return;
    setSubmittingFinalForm(true);
    try {
      const c = activeWorkflow.confirmation;
      const stepsToRun: Array<{ step: 1 | 2 | 3 | 4; notes: string; needed: boolean }> = [
        { step: 1, notes: step1Notes, needed: !c.step1_confirmed_at },
        { step: 2, notes: step2Notes, needed: !c.step2_confirmed_at },
        { step: 3, notes: step3Notes, needed: !c.step3_confirmed_at },
        { step: 4, notes: step4Notes, needed: true },
      ];

      let lastRes: { entry: CandidateWorkflowDto; offerAutoCreated: boolean } | null = null;
      for (const item of stepsToRun) {
        if (!item.needed) continue;
        lastRes = await apiClient.confirmInterviewStep(activeWorkflow.candidate.id, {
          step: item.step,
          notes: item.notes,
          department,
          annual_ctc: annualCtc,
          joining_date: joiningDate,
          work_location: workLocation,
          reporting_manager: reportingManager,
        });
      }
      invalidateAll();
      if (lastRes?.entry.offerLetter) {
        showToast(
          'Offer Letter Created Automatically!',
          `${lastRes.entry.offerLetter.offer_code} issued for ${lastRes.entry.candidate.full_name}`
        );
      }
    } catch (err) {
      showToast('Offer Generation Failed', err instanceof Error ? err.message : 'Error', true);
    } finally {
      setSubmittingFinalForm(false);
    }
  };

  const handleDownloadOffer = () => {
    const offer = activeWorkflow?.offerLetter;
    if (!offer) return;
    const blob = new Blob([offer.letter_text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${offer.offer_code}_${offer.candidate_name.replace(/\s+/g, '_')}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintOffer = () => {
    const offer = activeWorkflow?.offerLetter;
    if (!offer) return;
    const win = window.open('', '_blank', 'width=860,height=920');
    if (!win) {
      window.print();
      return;
    }
    const escaped = offer.letter_text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    win.document.write(
      `<!doctype html><html><head><title>${offer.offer_code} - Offer Letter</title><style>body{font-family:'Plus Jakarta Sans',system-ui,sans-serif;padding:48px;color:#131b2e;line-height:1.65;}pre{white-space:pre-wrap;font-family:inherit;font-size:15px;} .hdr{border-bottom:3px solid #004ac6;padding-bottom:14px;margin-bottom:24px;display:flex;justify-content:space-between;align-items:center;} .badge{background:#dbe1ff;color:#004ac6;padding:4px 10px;border-radius:6px;font-weight:700;font-size:12px;} .foot{margin-top:32px;padding-top:12px;border-top:1px solid #c3c6d7;font-size:11px;color:#434655;}</style></head><body><div class="hdr"><div><h2 style="margin:0;color:#004ac6;">BUDDY ENTERPRISE — OFFER LETTER</h2><div>${offer.offer_code}</div></div><span class="badge">VERIFIED OFFER</span></div><pre>${escaped}</pre><div class="foot">SHA-256 Verification Hash: ${offer.verification_sha256}</div></body></html>`
    );
    win.document.close();
    win.focus();
    win.print();
  };

  const handleSendOffer = async (channel: 'whatsapp' | 'email') => {
    if (!activeWorkflow?.offerLetter) return;
    setSendingOffer(true);
    try {
      const res = await apiClient.sendOfferLetter(activeWorkflow.candidate.id, channel);
      showToast(
        `Offer Sent via ${channel.toUpperCase()}`,
        `${res.offerLetter.offer_code} dispatched (${res.notification.status})`
      );
    } catch (err) {
      showToast('Send Failed', err instanceof Error ? err.message : 'Unable to dispatch offer', true);
    } finally {
      setSendingOffer(false);
    }
  };

  const conf = activeWorkflow?.confirmation;
  const offer = activeWorkflow?.offerLetter;
  const extras = activeWorkflow?.profileExtras;
  const completedSteps = activeWorkflow ? stepCount(activeWorkflow) : 0;
  const completedCount = workflows.filter((w) => w.candidate.check_in_status === 'completed').length;
  const offersCount = workflows.filter((w) => Boolean(w.offerLetter)).length;

  return (
    <div className="w-full px-margin py-space-lg flex flex-col gap-space-lg max-w-[1720px] mx-auto">
      {/* Header + Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-space-md">
        <div>
          <div className="flex items-center gap-space-xs text-primary font-label-sm uppercase tracking-wider">
            <span className="material-symbols-outlined text-[16px]">fact_check</span>
            <span>Module 04 // 4-Step Candidate &amp; Student Confirmation</span>
          </div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface mt-1">
            4-Step Interview Confirmation &amp; Side Offer Form
          </h1>
          <p className="font-body-md text-on-surface-variant">
            Review the candidate&apos;s complete profile &amp; resume, start the interview, confirm Steps 1–4, and submit the side form to auto-create the Offer Letter.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-space-sm">
          <div className="flex items-center p-1 bg-surface-container-lowest rounded-lg border border-outline-variant">
            {[
              { id: 'all' as const, label: `All (${workflows.length})` },
              { id: 'completed' as const, label: `Completed (${completedCount})` },
              { id: 'offer_ready' as const, label: `Offers (${offersCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewFilter(tab.id)}
                className={`px-3 py-1 rounded font-label-sm cursor-pointer ${
                  viewFilter === tab.id ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="relative">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">search</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, role..."
              className="pl-9 pr-3 h-10 rounded-lg bg-surface-container-lowest border border-outline-variant text-body-sm outline-none"
            />
          </div>
        </div>
      </div>

      {isError && (
        <div className="p-4 rounded-xl bg-error-container text-on-error-container font-body-md flex items-center justify-between gap-4">
          <span>
            API Error loading interview confirmations: <strong>{error instanceof Error ? error.message : 'Request failed'}</strong>.
            If your dev server was already running before updates, restart <code>npm run dev</code> in <code>client/</code> and refresh.
          </span>
        </div>
      )}

      {/* ALL CANDIDATES & INTERVIEW DATA TABLE */}
      <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md flex flex-col gap-space-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-title-md text-on-surface flex items-center gap-2">
            <span className="material-symbols-outlined text-primary text-[20px]">table_view</span>
            <span>All Registered &amp; Completed Interview Candidates ({filtered.length})</span>
          </h2>
          <span className="font-body-sm text-outline">Click any row to view full data + resume &amp; start 4-step confirmation</span>
        </div>
        <div className="overflow-x-auto max-h-[240px] overflow-y-auto">
          <table className="w-full text-left font-body-sm border-collapse">
            <thead>
              <tr className="bg-surface-container-low text-on-surface-variant font-label-sm uppercase sticky top-0">
                <th className="py-2 px-3">Candidate &amp; Code</th>
                <th className="py-2 px-3">Contact &amp; Address</th>
                <th className="py-2 px-3">Role &amp; Room</th>
                <th className="py-2 px-3">Resume &amp; Biometric</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Steps</th>
                <th className="py-2 px-3 text-right">Offer Letter</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-container">
              {filtered.map((w) => {
                const isSelected = activeWorkflow?.candidate.id === w.candidate.id;
                const stepsDone = stepCount(w);
                return (
                  <tr
                    key={w.candidate.id}
                    onClick={() => {
                      setSelectedCandidateId(w.candidate.id);
                      setShowResumePreview(false);
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-primary/10' : 'hover:bg-surface-container-low/70'
                    }`}
                  >
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full overflow-hidden bg-surface-container flex items-center justify-center font-bold text-primary shrink-0">
                          {w.candidate.profile_photo_url ? (
                            <img src={w.candidate.profile_photo_url} alt={w.candidate.full_name} className="w-full h-full object-cover" />
                          ) : (
                            w.candidate.full_name.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div>
                          <div className="font-semibold text-on-surface">{w.candidate.full_name}</div>
                          <div className="font-mono text-[11px] text-outline">
                            {w.candidate.candidate_code} {w.candidate.access_token_code ? `• ${w.candidate.access_token_code}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div>{w.candidate.email}</div>
                      <div className="text-[11px] text-outline">
                        {w.candidate.phone}
                        {w.profileExtras?.current_address ? ` • ${w.profileExtras.current_address}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-on-surface">{w.candidate.position_applied}</div>
                      <div className="text-[11px] text-outline">
                        {w.candidate.interview_room} • {new Date(w.candidate.interview_time).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full font-label-sm ${
                          w.candidate.has_embedding ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-outline'
                        }`}
                      >
                        {w.candidate.has_embedding ? '512-d Enrolled' : 'No Vector'}
                      </span>
                      {w.candidate.resume_filename && (
                        <div className="text-[11px] text-primary mt-0.5 truncate max-w-[160px]">{w.candidate.resume_filename}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full font-label-sm capitalize ${
                          w.candidate.check_in_status === 'completed' || w.candidate.check_in_status === 'checked_in'
                            ? 'bg-secondary-container text-on-secondary-container'
                            : 'bg-surface-container text-on-surface-variant'
                        }`}
                      >
                        {w.candidate.check_in_status === 'checked_in' ? 'In Interview' : w.candidate.check_in_status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-mono font-semibold text-primary">{stepsDone}/4</span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {w.offerLetter ? (
                        <span className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-mono font-semibold">
                          {w.offerLetter.offer_code}
                        </span>
                      ) : (
                        <span className="text-outline">Pending</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {isLoading ? (
        <div className="p-8 bg-surface-container-lowest rounded-xl text-body-md text-outline">Loading confirmation pipeline...</div>
      ) : !activeWorkflow || !conf ? (
        <div className="bg-surface-container-lowest rounded-xl p-8 text-center text-on-surface-variant shadow-sm">
          No matching candidates found. Register a candidate in HR &amp; Employees or /register to begin.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-space-lg items-start">
          {/* LEFT SIDE (7 cols): Complete Candidate Profile + Resume Viewer + Start Interview + 4 Steps */}
          <div className="xl:col-span-7 flex flex-col gap-space-md">
            {/* Complete Candidate & Interview Data Sheet */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-container pb-3">
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-surface-container flex items-center justify-center font-bold text-primary shrink-0 border border-outline-variant">
                    {activeWorkflow.candidate.profile_photo_url ? (
                      <img src={activeWorkflow.candidate.profile_photo_url} alt={activeWorkflow.candidate.full_name} className="w-full h-full object-cover" />
                    ) : (
                      activeWorkflow.candidate.full_name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div>
                    <div className="font-mono text-label-sm text-primary">
                      {activeWorkflow.candidate.candidate_code} •{' '}
                      {activeWorkflow.candidate.check_in_status === 'checked_in'
                        ? 'IN INTERVIEW'
                        : activeWorkflow.candidate.check_in_status.toUpperCase()}
                    </div>
                    <h2 className="font-headline-sm text-on-surface">{activeWorkflow.candidate.full_name}</h2>
                    <div className="font-body-sm text-on-surface-variant">{activeWorkflow.candidate.position_applied}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={startingInterview || activeWorkflow.candidate.check_in_status === 'checked_in'}
                    onClick={handleStartInterview}
                    className="px-3.5 py-2 rounded-lg bg-primary text-on-primary hover:bg-primary-container font-label-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px]">play_circle</span>
                    <span>
                      {startingInterview
                        ? 'Starting...'
                        : activeWorkflow.candidate.check_in_status === 'checked_in'
                          ? 'Interview Active'
                          : 'Start Interview'}
                    </span>
                  </button>
                  <span
                    className={`px-3 py-1.5 rounded-full font-label-md ${
                      offer ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-primary'
                    }`}
                  >
                    {offer ? '4/4 Offer Ready' : `${completedSteps} / 4 Confirmed`}
                  </span>
                </div>
              </div>

              {/* Candidate Personal + Interview Data Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-body-sm">
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Email</div>
                  <div className="font-medium text-on-surface break-all">{activeWorkflow.candidate.email}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Mobile / WhatsApp</div>
                  <div className="font-medium text-on-surface">{activeWorkflow.candidate.phone}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Room &amp; Schedule</div>
                  <div className="font-medium text-on-surface">
                    {activeWorkflow.candidate.interview_room} • {new Date(activeWorkflow.candidate.interview_time).toLocaleString()}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Pass Token &amp; Check-In</div>
                  <div className="font-mono text-on-surface">
                    {activeWorkflow.candidate.access_token_code ?? '—'} •{' '}
                    {activeWorkflow.candidate.check_in_at
                      ? new Date(activeWorkflow.candidate.check_in_at).toLocaleTimeString()
                      : activeWorkflow.candidate.check_in_status}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Current Address</div>
                  <div className="font-medium text-on-surface">{extras?.current_address ?? 'Not specified'}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface-container-low">
                  <div className="font-label-sm text-outline">Date of Birth &amp; Biometrics</div>
                  <div className="font-medium text-on-surface">
                    {extras?.date_of_birth ?? 'DOB N/A'} • {activeWorkflow.candidate.has_embedding ? '512-d Enrolled' : 'Photo Pending'}
                  </div>
                </div>
              </div>

              {/* RESUME VIEWER & SKILLS PANEL FOR INTERVIEWER */}
              <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-primary text-[20px]">description</span>
                    <div>
                      <div className="font-title-md text-on-surface">
                        Candidate Resume: {activeWorkflow.candidate.resume_filename ?? 'No resume file attached yet'}
                      </div>
                      <div className="font-mono text-[11px] text-outline">
                        {activeWorkflow.candidate.resume_sha256
                          ? `SHA-256: ${activeWorkflow.candidate.resume_sha256.slice(0, 16)}...`
                          : 'Attach a PDF/DOCX/TXT/Image resume to review skills & portrait before starting'}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {extras?.resume_url && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowResumePreview((p) => !p)}
                          className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm cursor-pointer"
                        >
                          {showResumePreview ? 'Hide Resume' : 'View Resume'}
                        </button>
                        <a
                          href={extras.resume_url}
                          target="_blank"
                          rel="noreferrer"
                          className="px-2.5 py-1 rounded bg-surface-container-highest text-on-surface font-label-sm"
                        >
                          Open / Download
                        </a>
                      </>
                    )}
                    <label className="px-2.5 py-1 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer">
                      {attachingResume ? 'Uploading...' : extras?.resume_url ? 'Replace Resume' : 'Attach Resume'}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.txt,image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleAttachResume(f);
                        }}
                      />
                    </label>
                  </div>
                </div>

                {extras?.detected_skills && extras.detected_skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {extras.detected_skills.map((sk) => (
                      <span key={sk} className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-label-sm">
                        {sk}
                      </span>
                    ))}
                  </div>
                )}

                {extras?.resume_text && (
                  <div className="p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant/40 text-body-sm text-on-surface-variant max-h-28 overflow-y-auto whitespace-pre-wrap">
                    {extras.resume_text}
                  </div>
                )}

                {showResumePreview && extras?.resume_url && (
                  <div className="w-full h-80 rounded-lg overflow-hidden border border-outline-variant bg-white">
                    <iframe
                      title={`Resume preview for ${activeWorkflow.candidate.full_name}`}
                      src={extras.resume_url}
                      className="w-full h-full border-0"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* 4 Confirmation Steps Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
              {/* STEP 1 */}
              <div className={`p-space-md rounded-xl bg-surface-container-lowest shadow-sm border-l-4 ${conf.step1_confirmed_at ? 'border-secondary' : 'border-primary'} flex flex-col gap-2.5`}>
                <div className="flex items-center justify-between">
                  <span className="font-label-sm uppercase text-primary font-bold">Step 1 // Identity &amp; Documents</span>
                  <span className={`px-2 py-0.5 rounded-full font-label-sm ${conf.step1_confirmed_at ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-outline'}`}>
                    {conf.step1_confirmed_at ? 'Confirmed' : 'Pending'}
                  </span>
                </div>
                <p className="font-body-sm text-on-surface-variant">
                  Verify ID, resume &amp; face match ({activeWorkflow.candidate.has_embedding ? '512-d Enrolled' : 'Manual'}).
                </p>
                <input
                  value={step1Notes}
                  onChange={(e) => setStep1Notes(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low text-body-sm outline-none"
                />
                {conf.step1_confirmed_at ? (
                  <div className="font-body-sm text-secondary font-semibold">
                    Confirmed by {conf.step1_confirmed_by} • {new Date(conf.step1_confirmed_at).toLocaleString()}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyStep !== null || submittingFinalForm}
                    onClick={() => handleConfirmStep(1)}
                    className="h-9 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer disabled:opacity-50"
                  >
                    {busyStep === 1 ? 'Confirming...' : 'Confirm Step 1'}
                  </button>
                )}
              </div>

              {/* STEP 2 */}
              <div className={`p-space-md rounded-xl bg-surface-container-lowest shadow-sm border-l-4 ${conf.step2_confirmed_at ? 'border-secondary' : conf.step1_confirmed_at ? 'border-primary' : 'border-outline-variant'} flex flex-col gap-2.5`}>
                <div className="flex items-center justify-between">
                  <span className="font-label-sm uppercase text-primary font-bold">Step 2 // Technical &amp; Panel</span>
                  <span className={`px-2 py-0.5 rounded-full font-label-sm ${conf.step2_confirmed_at ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-outline'}`}>
                    {conf.step2_confirmed_at ? 'Confirmed' : conf.step1_confirmed_at ? 'Ready' : 'Locked'}
                  </span>
                </div>
                <p className="font-body-sm text-on-surface-variant">
                  Confirm panel evaluation score &amp; technical round clearance.
                </p>
                <input
                  value={step2Notes}
                  onChange={(e) => setStep2Notes(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low text-body-sm outline-none"
                />
                {conf.step2_confirmed_at ? (
                  <div className="font-body-sm text-secondary font-semibold">
                    Confirmed by {conf.step2_confirmed_by} • {new Date(conf.step2_confirmed_at).toLocaleString()}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!conf.step1_confirmed_at || busyStep !== null || submittingFinalForm}
                    onClick={() => handleConfirmStep(2)}
                    className="h-9 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer disabled:opacity-40"
                  >
                    {busyStep === 2 ? 'Confirming...' : 'Confirm Step 2'}
                  </button>
                )}
              </div>

              {/* STEP 3 */}
              <div className={`p-space-md rounded-xl bg-surface-container-lowest shadow-sm border-l-4 ${conf.step3_confirmed_at ? 'border-secondary' : conf.step2_confirmed_at ? 'border-primary' : 'border-outline-variant'} flex flex-col gap-2.5`}>
                <div className="flex items-center justify-between">
                  <span className="font-label-sm uppercase text-primary font-bold">Step 3 // HR &amp; Package</span>
                  <span className={`px-2 py-0.5 rounded-full font-label-sm ${conf.step3_confirmed_at ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-outline'}`}>
                    {conf.step3_confirmed_at ? 'Confirmed' : conf.step2_confirmed_at ? 'Ready' : 'Locked'}
                  </span>
                </div>
                <p className="font-body-sm text-on-surface-variant">
                  Confirm CTC, joining date, department, and work location.
                </p>
                <input
                  value={step3Notes}
                  onChange={(e) => setStep3Notes(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low text-body-sm outline-none"
                />
                {conf.step3_confirmed_at ? (
                  <div className="font-body-sm text-secondary font-semibold">
                    Confirmed by {conf.step3_confirmed_by} • {new Date(conf.step3_confirmed_at).toLocaleString()}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!conf.step2_confirmed_at || busyStep !== null || submittingFinalForm}
                    onClick={() => handleConfirmStep(3)}
                    className="h-9 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer disabled:opacity-40"
                  >
                    {busyStep === 3 ? 'Confirming...' : 'Confirm Step 3'}
                  </button>
                )}
              </div>

              {/* STEP 4 */}
              <div className={`p-space-md rounded-xl bg-surface-container-lowest shadow-sm border-l-4 ${conf.step4_confirmed_at ? 'border-secondary' : conf.step3_confirmed_at ? 'border-tertiary' : 'border-outline-variant'} flex flex-col gap-2.5`}>
                <div className="flex items-center justify-between">
                  <span className="font-label-sm uppercase text-tertiary font-bold">Step 4 // Final Approval</span>
                  <span className={`px-2 py-0.5 rounded-full font-label-sm ${conf.step4_confirmed_at ? 'bg-secondary-container text-on-secondary-container' : conf.step3_confirmed_at ? 'bg-tertiary-fixed text-on-tertiary-fixed' : 'bg-surface-container text-outline'}`}>
                    {conf.step4_confirmed_at ? 'Offer Issued' : conf.step3_confirmed_at ? 'Final Ready' : 'Locked'}
                  </span>
                </div>
                <p className="font-body-sm text-on-surface-variant">
                  Last confirmation gate that generates the official Offer Letter.
                </p>
                <input
                  value={step4Notes}
                  onChange={(e) => setStep4Notes(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-surface-container-low text-body-sm outline-none"
                />
                {conf.step4_confirmed_at ? (
                  <div className="font-body-sm text-secondary font-semibold">
                    Approved by {conf.step4_confirmed_by} • {new Date(conf.step4_confirmed_at).toLocaleString()}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!conf.step3_confirmed_at || busyStep !== null || submittingFinalForm}
                    onClick={() => handleConfirmStep(4)}
                    className="h-9 rounded-lg bg-secondary text-on-secondary font-label-md cursor-pointer disabled:opacity-40"
                  >
                    {busyStep === 4 ? 'Generating...' : 'Confirm Step 4'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT SIDE (5 cols): Last Confirmation Form -> Auto-Create Offer Letter */}
          <div className="xl:col-span-5 flex flex-col gap-space-md">
            <form
              onSubmit={handleFinalSideFormSubmit}
              className="bg-surface-container-lowest rounded-xl shadow-md border-t-4 border-secondary p-space-lg flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-label-sm uppercase text-secondary font-bold">Last Confirmation Form</span>
                  <h3 className="font-headline-sm text-on-surface">Create Offer Letter</h3>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-surface-container text-label-sm font-mono">
                  {activeWorkflow.candidate.candidate_code}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-center font-label-sm">
                {[
                  { label: 'S1 Docs', done: Boolean(conf.step1_confirmed_at) },
                  { label: 'S2 Panel', done: Boolean(conf.step2_confirmed_at) },
                  { label: 'S3 HR', done: Boolean(conf.step3_confirmed_at) },
                  { label: 'S4 Offer', done: Boolean(conf.step4_confirmed_at) },
                ].map((s) => (
                  <div
                    key={s.label}
                    className={`py-1 rounded ${
                      s.done ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low text-outline'
                    }`}
                  >
                    {s.label}
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-2 text-body-sm">
                <label className="flex flex-col gap-1">
                  <span className="font-label-sm text-outline">Candidate &amp; Role</span>
                  <input
                    readOnly
                    value={`${activeWorkflow.candidate.full_name} — ${activeWorkflow.candidate.position_applied}`}
                    className="h-9 px-3 rounded-lg bg-surface-container text-on-surface outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-outline">Department</span>
                    <input
                      required
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-outline">Annual CTC / Salary</span>
                    <input
                      required
                      value={annualCtc}
                      onChange={(e) => setAnnualCtc(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-outline">Joining Date</span>
                    <input
                      required
                      type="date"
                      value={joiningDate}
                      onChange={(e) => setJoiningDate(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label-sm text-outline">Work Location</span>
                    <input
                      required
                      value={workLocation}
                      onChange={(e) => setWorkLocation(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="font-label-sm text-outline">Reporting Manager</span>
                  <input
                    required
                    value={reportingManager}
                    onChange={(e) => setReportingManager(e.target.value)}
                    className="h-9 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label-sm text-outline">Final Approval Remarks</span>
                  <textarea
                    rows={2}
                    value={step4Notes}
                    onChange={(e) => setStep4Notes(e.target.value)}
                    className="p-2.5 rounded-lg bg-surface-container-low border border-outline-variant outline-none"
                  />
                </label>
              </div>

              {completedSteps < 3 && !offer && (
                <button
                  type="button"
                  disabled={submittingFinalForm || busyStep !== null}
                  onClick={() => handleConfirmStep((completedSteps + 1) as 1 | 2 | 3)}
                  className="h-10 rounded-lg bg-primary text-on-primary hover:bg-primary-container font-label-lg shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {busyStep === completedSteps + 1
                    ? `Confirming Step ${completedSteps + 1}...`
                    : `Confirm Next Step (${completedSteps + 1}/4) →`}
                </button>
              )}

              <button
                type="submit"
                disabled={submittingFinalForm || busyStep !== null}
                className="h-10 rounded-lg bg-secondary text-on-secondary hover:opacity-95 font-label-lg shadow-sm cursor-pointer disabled:opacity-50"
              >
                {submittingFinalForm
                  ? 'Confirming & Generating Offer Letter...'
                  : offer
                    ? 'Update & Regenerate Offer Letter'
                    : completedSteps < 3
                      ? 'Fast-Track Steps 1–4 & Auto-Create Offer Letter'
                      : 'Confirm Step 4 (Last Confirmation) & Auto-Create Offer Letter'}
              </button>
            </form>

            {offer && (
              <div className="bg-surface-container-lowest rounded-xl shadow-md border border-secondary/40 p-space-md flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-container pb-2">
                  <div>
                    <div className="font-title-md text-secondary flex items-center gap-1">
                      <span className="material-symbols-outlined text-[18px]">workspace_premium</span>
                      <span>Offer Letter ({offer.offer_code})</span>
                    </div>
                    <div className="font-mono text-[11px] text-outline">
                      SHA-256: {offer.verification_sha256.slice(0, 20)}...
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={handlePrintOffer}
                      className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm cursor-pointer"
                    >
                      Print / PDF
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadOffer}
                      className="px-2.5 py-1 rounded bg-surface-container text-on-surface font-label-sm cursor-pointer"
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      disabled={sendingOffer}
                      onClick={() => handleSendOffer('whatsapp')}
                      className="px-2.5 py-1 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer disabled:opacity-50"
                    >
                      {sendingOffer ? 'Sending...' : 'Send WhatsApp'}
                    </button>
                  </div>
                </div>
                <pre className="p-3 rounded-lg bg-surface-container-low text-on-surface font-body-sm whitespace-pre-wrap max-h-[340px] overflow-y-auto leading-relaxed">
                  {offer.letter_text}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
