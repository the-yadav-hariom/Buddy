import React, { useRef, useState } from 'react';
import { apiClient } from '../api/client';
import type { CandidateDto } from '../types/api';

const POSITION_OPTIONS = [
  'Full Stack Developer',
  'Frontend Developer',
  'Backend Developer',
  'React.js Developer',
  'Node.js Developer',
  'Java Developer',
  'Software Engineer',
  'Other',
];

const PHONE_REGEX = /^[+]?[0-9\s\-()]{7,20}$/;

interface PublicRegistrationPageProps {
  onBackToLogin: (candidateId?: string) => void;
}

export default function PublicRegistrationPage({ onBackToLogin }: PublicRegistrationPageProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [positionSelected, setPositionSelected] = useState('Full Stack Developer');
  const [customPosition, setCustomPosition] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');

  const [resumePayload, setResumePayload] = useState<{ base64: string; filename: string; mimeType: string } | null>(null);
  const [photoBase64, setPhotoBase64] = useState('');
  const [supportingDocName, setSupportingDocName] = useState('');
  const [detectedSkills, setDetectedSkills] = useState<string[]>([]);
  const [parsingResume, setParsingResume] = useState(false);

  const [webcamOn, setWebcamOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedResult, setSubmittedResult] = useState<{
    candidate: CandidateDto;
    confirmationMessage: string;
    photoCaughtFromResume?: boolean;
  } | null>(null);

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setWebcamOn(false);
  };

  const handleToggleWebcam = async () => {
    if (webcamOn) {
      stopWebcam();
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 360 } });
      streamRef.current = media;
      setWebcamOn(true);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = media;
      }, 60);
    } catch {
      setErrorMsg('Webcam unavailable — please upload a photo image instead.');
    }
  };

  const captureWebcamPhoto = () => {
    if (!videoRef.current) return;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    setPhotoBase64(canvas.toDataURL('image/jpeg', 0.9));
    stopWebcam();
  };

  const handleResumeChange = (file: File) => {
    setParsingResume(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result);
      setResumePayload({ base64: b64, filename: file.name, mimeType: file.type || 'application/octet-stream' });
      try {
        const parsed = await apiClient.publicParseResume(b64, file.name, file.type || 'application/octet-stream');
        if (parsed.detected.full_name && !fullName) setFullName(parsed.detected.full_name);
        if (parsed.detected.email && !email) setEmail(parsed.detected.email);
        if (parsed.detected.phone && !phone) setPhone(parsed.detected.phone);
        if (parsed.caughtPhotoBase64 && !photoBase64) setPhotoBase64(parsed.caughtPhotoBase64);
        setDetectedSkills(parsed.detected.skills ?? []);
      } catch {
        // Allow manual entry if parsing fails
      } finally {
        setParsingResume(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!PHONE_REGEX.test(phone.trim())) {
      setErrorMsg('Please enter a valid mobile number (e.g., +971 50 123 4567 or +91 9876543210).');
      return;
    }

    const finalPosition =
      positionSelected === 'Other' ? (customPosition.trim() || 'Other') : positionSelected;

    setSubmitting(true);
    try {
      const res = await apiClient.publicRegisterCandidate({
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        position_applied: finalPosition,
        current_address: currentAddress.trim() || undefined,
        date_of_birth: dateOfBirth || undefined,
        interview_time: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        resumeBase64: resumePayload?.base64,
        resumeFilename: resumePayload?.filename,
        resumeMimeType: resumePayload?.mimeType,
        photoBase64: photoBase64 || undefined,
        supportingDocFilename: supportingDocName || undefined,
      });
      stopWebcam();
      setSubmittedResult({
        candidate: res,
        confirmationMessage:
          res.confirmationMessage ??
          'Thank you for completing your BUDDY shortlisted candidate registration. Your information has been successfully submitted. Our HR team will contact you regarding the next steps.',
        photoCaughtFromResume: res.photoCaughtFromResume,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background py-8 px-4 flex flex-col items-center">
      <div className="max-w-2xl w-full flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-9 px-3 bg-primary rounded-lg flex items-center gap-1.5 text-on-primary shadow-sm">
              <span className="material-symbols-outlined text-[20px]">fingerprint</span>
              <span className="font-headline-sm">BUDDY</span>
            </div>
            <span className="font-label-sm px-2 py-0.5 rounded bg-surface-container-high text-primary uppercase">
              Candidate Portal
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              stopWebcam();
              onBackToLogin();
            }}
            className="text-label-md text-primary hover:underline cursor-pointer"
          >
            Staff Console Login →
          </button>
        </div>

        <div className="bg-surface-container-lowest rounded-xl shadow-md border-t-4 border-primary p-space-lg">
          <h1 className="font-headline-md text-on-surface">BUDDY – Shortlisted Candidate Registration Form</h1>
          <p className="font-body-md text-on-surface-variant mt-2">
            Congratulations! You have been shortlisted for the next stage of recruitment at BUDDY. Please complete this registration form and submit the required information.
          </p>
          <div className="mt-3 text-label-sm text-outline">
            <span className="text-error font-bold">*</span> Indicates required question
          </div>
        </div>

        {submittedResult ? (
          <div className="bg-surface-container-lowest rounded-xl shadow-md p-space-xl flex flex-col gap-4 border border-secondary/40">
            <div className="flex items-center gap-3 text-secondary">
              <span className="material-symbols-outlined text-[32px]">check_circle</span>
              <div>
                <h2 className="font-headline-sm text-on-surface">Registration Submitted Successfully</h2>
                <span className="font-mono text-body-sm text-outline">
                  Candidate ID: {submittedResult.candidate.candidate_code} • Pass Token: {submittedResult.candidate.access_token_code}
                </span>
              </div>
            </div>

            <p className="font-body-md text-on-surface-variant bg-surface-container-low p-space-md rounded-lg">
              {submittedResult.confirmationMessage}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-body-sm">
              <div className="p-3 rounded-lg bg-surface-container-low">
                <div className="text-outline font-label-sm uppercase">Position Applied</div>
                <div className="font-semibold text-on-surface mt-0.5">{submittedResult.candidate.position_applied}</div>
              </div>
              <div className="p-3 rounded-lg bg-surface-container-low">
                <div className="text-outline font-label-sm uppercase">Biometric Enrollment</div>
                <div className="font-semibold text-secondary mt-0.5">
                  {submittedResult.candidate.has_embedding
                    ? submittedResult.photoCaughtFromResume
                      ? 'Enrolled from Resume Photo (512-d)'
                      : 'Face Vector Enrolled (512-d)'
                    : 'Submitted (Enroll photo at reception)'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSubmittedResult(null);
                  setFullName('');
                  setEmail('');
                  setPhone('');
                  setCurrentAddress('');
                  setDateOfBirth('');
                  setResumePayload(null);
                  setPhotoBase64('');
                  setSupportingDocName('');
                  setDetectedSkills([]);
                }}
                className="px-4 py-2 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer"
              >
                Submit Another Response
              </button>
              <button
                type="button"
                onClick={() => onBackToLogin(submittedResult.candidate.id)}
                className="px-4 py-2 rounded-lg bg-secondary text-on-secondary font-label-md cursor-pointer"
              >
                Open 4-Step Interview Confirmation &amp; Offer Form →
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {errorMsg && (
              <div className="p-3 rounded-lg bg-error-container text-on-error-container font-body-sm">
                {errorMsg}
              </div>
            )}

            {/* Question 1 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">
                1. Full Name <span className="text-error">*</span>
              </label>
              <input
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Your full legal name"
                className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary"
              />
            </div>

            {/* Question 2 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">
                2. Email Address <span className="text-error">*</span>
              </label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="candidate@example.com"
                className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary"
              />
            </div>

            {/* Question 3 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">
                3. Mobile Number <span className="text-error">*</span>
              </label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+971 50 123 4567 or +91 9876543210"
                className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary"
              />
              <span className="font-body-sm text-outline">Include country code if applicable (7-20 digits).</span>
            </div>

            {/* Question 4 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">
                4. Applied Position / Post <span className="text-error">*</span>
              </label>
              <select
                required
                value={positionSelected}
                onChange={(e) => setPositionSelected(e.target.value)}
                className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary"
              >
                {POSITION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              {positionSelected === 'Other' && (
                <input
                  value={customPosition}
                  onChange={(e) => setCustomPosition(e.target.value)}
                  placeholder="Specify position applied for"
                  className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary mt-1"
                />
              )}
            </div>

            {/* Question 5 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">5. Current Address</label>
              <textarea
                rows={3}
                value={currentAddress}
                onChange={(e) => setCurrentAddress(e.target.value)}
                placeholder="Street, city, state/emirate, postal code"
                className="p-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary"
              />
            </div>

            {/* Question 6 */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-2">
              <label className="font-title-md text-on-surface">6. Date of Birth</label>
              <input
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="h-10 px-3 rounded-lg bg-surface-container-low border border-outline-variant outline-none focus:border-primary max-w-xs"
              />
            </div>

            {/* Section 7: Document Uploads */}
            <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-3">
              <div>
                <h2 className="font-title-md text-on-surface">Document Uploads</h2>
                <p className="font-body-sm text-on-surface-variant">
                  Please upload your updated resume and supporting documents below. Embedded resume portraits or uploaded photos enroll automatically for touchless lobby check-in.
                </p>
              </div>

              <label className="p-3 rounded-lg bg-surface-container-low border border-dashed border-primary/50 cursor-pointer flex items-center justify-between gap-3">
                <div>
                  <div className="font-label-lg text-primary">
                    {parsingResume
                      ? 'Parsing resume & catching portrait...'
                      : resumePayload
                        ? `Resume Attached: ${resumePayload.filename}`
                        : '1. Updated Resume (PDF / DOCX / TXT / Image)'}
                  </div>
                  <div className="font-body-sm text-outline">
                    Auto-extracts your embedded photo and skills when present
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded bg-primary text-on-primary font-label-sm shrink-0">Choose File</span>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.txt,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleResumeChange(f);
                  }}
                />
              </label>

              {detectedSkills.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detectedSkills.map((sk) => (
                    <span key={sk} className="px-2 py-0.5 rounded bg-secondary-container text-on-secondary-container font-label-sm">
                      {sk}
                    </span>
                  ))}
                </div>
              )}

              <div className="p-3 rounded-lg bg-surface-container-low flex flex-col gap-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="font-label-lg text-on-surface">2. Candidate Portrait Photo (for Lobby Face Check-In)</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleToggleWebcam}
                      className="px-2.5 py-1 rounded bg-surface-container-highest text-on-surface font-label-sm cursor-pointer"
                    >
                      {webcamOn ? 'Close Camera' : 'Take Selfie'}
                    </button>
                    <label className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm cursor-pointer">
                      Upload Photo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            const rd = new FileReader();
                            rd.onload = () => setPhotoBase64(String(rd.result));
                            rd.readAsDataURL(f);
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {webcamOn && (
                  <div className="flex flex-col items-start gap-2">
                    <video ref={videoRef} autoPlay playsInline muted className="w-60 h-44 rounded-lg bg-inverse-surface object-cover" />
                    <button
                      type="button"
                      onClick={captureWebcamPhoto}
                      className="px-3 py-1.5 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer"
                    >
                      Capture Photo
                    </button>
                  </div>
                )}

                {photoBase64 && (
                  <div className="flex items-center gap-3 mt-1">
                    <img src={photoBase64} alt="Candidate portrait" className="w-16 h-16 rounded-lg object-cover border-2 border-secondary" />
                    <span className="font-body-sm text-secondary font-semibold">Portrait ready for biometric check-in</span>
                  </div>
                )}
              </div>

              <label className="p-3 rounded-lg bg-surface-container-low border border-outline-variant cursor-pointer flex items-center justify-between gap-3">
                <div>
                  <div className="font-label-lg text-on-surface">
                    {supportingDocName ? `Supporting Doc: ${supportingDocName}` : '3. Supporting Document / ID (Optional)'}
                  </div>
                  <div className="font-body-sm text-outline">Passport / National ID / Portfolio PDF</div>
                </div>
                <span className="px-3 py-1.5 rounded bg-surface-container-highest text-on-surface font-label-sm shrink-0">Browse</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setSupportingDocName(f.name);
                  }}
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-1 pb-6">
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-3 rounded-lg bg-primary text-on-primary hover:bg-primary-container font-label-lg shadow-sm cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Submitting Registration...' : 'Submit Registration Form'}
              </button>
              <span className="font-body-sm text-outline">Connected live to BUDDY HR Queue</span>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
