import crypto from 'node:crypto';
import type { CandidateConfirmationRecord, CandidateRecord, OfferLetterRecord } from '../repositories/types.ts';

export function defaultJoiningDateIso(): string {
  const dt = new Date(Date.now() + 14 * 24 * 3600 * 1000);
  return dt.toISOString().slice(0, 10);
}

export function buildOfferLetterRecord(input: {
  id?: string;
  companyName: string;
  candidate: CandidateRecord;
  confirmation: CandidateConfirmationRecord;
  issuedBy: string;
}): OfferLetterRecord {
  const issuedAt = new Date().toISOString();
  const year = issuedAt.slice(0, 4);
  const rand = Math.floor(1000 + Math.random() * 9000);
  const offerCode = `OFR-${year}-${rand}`;
  const joiningDate = input.confirmation.joining_date || defaultJoiningDateIso();
  const department = input.confirmation.department || 'Engineering';
  const annualCtc = input.confirmation.annual_ctc || 'INR 12,00,000 / AED 180,000 per annum';
  const workLocation = input.confirmation.work_location || 'Hybrid // HQ';
  const reportingManager = input.confirmation.reporting_manager || 'Engineering Director';

  const letterText = [
    `${input.companyName.toUpperCase()} — OFFICIAL OFFER OF EMPLOYMENT`,
    `Offer Reference: ${offerCode} | Date: ${issuedAt.slice(0, 10)}`,
    ``,
    `Dear ${input.candidate.full_name},`,
    ``,
    `Congratulations! Following successful completion of all 4 interview confirmation stages`,
    `(Document & Biometric Verification, Technical Panel Evaluation, HR Package Alignment, and Final Management Approval),`,
    `we are delighted to offer you the full-time position of ${input.candidate.position_applied} in the ${department} department at ${input.companyName}.`,
    ``,
    `Key Terms of Your Offer:`,
    `- Candidate ID: ${input.candidate.candidate_code}`,
    `- Position: ${input.candidate.position_applied}`,
    `- Department: ${department}`,
    `- Compensation (CTC): ${annualCtc}`,
    `- Proposed Joining Date: ${joiningDate}`,
    `- Work Location: ${workLocation}`,
    `- Reporting To: ${reportingManager}`,
    ``,
    `Pre-Joining Confirmation:`,
    `1. Identity & Document Verification: Confirmed by ${input.confirmation.step1_confirmed_by ?? input.issuedBy}`,
    `2. Technical / Panel Evaluation: Confirmed by ${input.confirmation.step2_confirmed_by ?? input.issuedBy}`,
    `3. HR & Compensation Alignment: Confirmed by ${input.confirmation.step3_confirmed_by ?? input.issuedBy}`,
    `4. Final Executive Approval: Confirmed by ${input.issuedBy}`,
    ``,
    `Please reply to this offer or present your pass (${input.candidate.access_token_code ?? input.candidate.candidate_code}) at reception on your joining date.`,
    ``,
    `Warm regards,`,
    `${input.issuedBy}`,
    `Talent Acquisition & People Operations, ${input.companyName}`,
  ].join('\n');

  const verificationSha256 = crypto
    .createHash('sha256')
    .update(`${offerCode}:${input.candidate.id}:${annualCtc}:${joiningDate}:${issuedAt}`)
    .digest('hex');

  return {
    id: input.id ?? crypto.randomUUID(),
    offer_code: offerCode,
    candidate_id: input.candidate.id,
    candidate_code: input.candidate.candidate_code,
    candidate_name: input.candidate.full_name,
    candidate_email: input.candidate.email,
    role_title: input.candidate.position_applied,
    department,
    annual_ctc: annualCtc,
    joining_date: joiningDate,
    work_location: workLocation,
    reporting_manager: reportingManager,
    issued_by: input.issuedBy,
    issued_at: issuedAt,
    letter_text: letterText,
    verification_sha256: verificationSha256,
  };
}
