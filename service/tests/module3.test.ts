import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config/env.ts';
import { StructuredLogger } from '../src/utils/logger.ts';
import { SqliteBiometricRepository } from '../src/repositories/sqlite.repository.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import { LocalNodeFaceProvider } from '../src/providers/face.provider.ts';
import { LocalDiskStorageProvider } from '../src/providers/storage.provider.ts';
import { WhatsAppBusinessNotifier } from '../src/providers/notifier.provider.ts';
import { createRequestHandler } from '../src/http/router.ts';

const EMBEDDED_FACE_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001449444154789c63f8cfc0c0c0f09f818101001d1603fd89643a490000000049454e44ae426082',
  'hex'
);

const DIFFERENT_LIVE_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001449444154789c63606060f8ffff3f03030300180201f93d8c4c110000000049454e44ae426082',
  'hex'
);

function invokeRouter(
  handler: ReturnType<typeof createRequestHandler>,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: Buffer | string } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter() as unknown as Parameters<typeof handler>[0];
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost:4000', ...(opts.headers ?? {}) };
    (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: '127.0.0.1' };
    req.destroy = () => req;

    const chunks: Buffer[] = [];
    let status = 200;

    const res = new EventEmitter() as unknown as Parameters<typeof handler>[1];
    res.setHeader = () => res;
    res.writeHead = (code: number) => {
      status = code;
      return res;
    };
    res.write = (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: Buffer | string) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      resolve({ status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} });
      return res;
    };

    handler(req, res).catch(reject);
    process.nextTick(() => {
      if (opts.body !== undefined) {
        req.emit('data', Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(opts.body));
      }
      req.emit('end');
    });
  });
}

test('Resume Photo Catch + Candidate Add + Compare Live Camera Pic', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-m3-'));
  const config = loadConfig();
  config.sqlitePath = path.join(tmpDir, 'test.db');
  config.storageLocalDir = path.join(tmpDir, 'uploads');

  const repo = new SqliteBiometricRepository(config.sqlitePath);
  await repo.init();
  await seedIfEmpty(repo);

  const handler = createRequestHandler({
    config,
    logger: new StructuredLogger('error'),
    repo,
    faceProvider: new LocalNodeFaceProvider(),
    storageProvider: new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes),
    notifier: new WhatsAppBusinessNotifier(config),
  });

  const login = await invokeRouter(handler, 'POST', '/api/auth/login', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@buddy.ai', password: 'Admin@123' }),
  });
  const token = String(login.json.token);

  // Build a mock PDF buffer containing candidate text + embedded PNG portrait
  const mockPdf = Buffer.concat([
    Buffer.from('%PDF-1.4\n(Sara Al-Qahtani) Tj\n(sara.qahtani@ai.ae) Tj\n(+971 50 888 9999) Tj\n(PyTorch OpenCV) Tj\nstream\n', 'latin1'),
    EMBEDDED_FACE_PNG,
    Buffer.from('\nendstream\n%%EOF', 'latin1'),
  ]);
  const resumeBase64 = `data:application/pdf;base64,${mockPdf.toString('base64')}`;

  // 1. Parse resume and catch embedded portrait
  const parsed = await invokeRouter(handler, 'POST', '/api/candidates/parse-resume', {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ fileBase64: resumeBase64, filename: 'sara_resume.pdf', mimeType: 'application/pdf' }),
  });
  assert.equal(parsed.status, 200);
  const detected = parsed.json.detected as { email: string; skills: string[] };
  assert.equal(detected.email, 'sara.qahtani@ai.ae');
  assert.ok(detected.skills.includes('PyTorch'));
  assert.ok(typeof parsed.json.caughtPhotoBase64 === 'string' && parsed.json.caughtPhotoBase64.startsWith('data:image/png'));

  // 2. Register candidate with resume -> catches photo & enrolls 512-d embedding
  const created = await invokeRouter(handler, 'POST', '/api/candidates', {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      full_name: 'Sara Al-Qahtani',
      email: 'sara.qahtani@ai.ae',
      phone: '+971 50 888 9999',
      position_applied: 'Computer Vision Engineer',
      interview_time: new Date().toISOString(),
      resumeBase64,
      resumeFilename: 'sara_resume.pdf',
      resumeMimeType: 'application/pdf',
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.has_embedding, true);
  assert.equal(created.json.photoCaughtFromResume, true);
  const candId = String(created.json.id);

  // 3. Compare matching live pic -> verified & status becomes checked_in
  const matchCompare = await invokeRouter(handler, 'POST', `/api/candidates/${candId}/compare-live`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ imageBase64: `data:image/png;base64,${EMBEDDED_FACE_PNG.toString('base64')}` }),
  });
  assert.equal(matchCompare.status, 200);
  assert.equal(matchCompare.json.verified, true);
  assert.equal(matchCompare.json.band, 'match');
  assert.equal((matchCompare.json.candidate as { check_in_status: string }).check_in_status, 'checked_in');

  // 4. Compare mismatched live pic -> verified === false
  const mismatchCompare = await invokeRouter(handler, 'POST', `/api/candidates/${candId}/compare-live`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ imageBase64: `data:image/png;base64,${DIFFERENT_LIVE_PNG.toString('base64')}` }),
  });
  assert.equal(mismatchCompare.status, 200);
  assert.equal(mismatchCompare.json.verified, false);

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Public Registration Form (/register) & Google Form Webhook Sync', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-form-'));
  const config = loadConfig();
  config.sqlitePath = path.join(tmpDir, 'test.db');
  config.storageLocalDir = path.join(tmpDir, 'uploads');

  const repo = new SqliteBiometricRepository(config.sqlitePath);
  await repo.init();
  await seedIfEmpty(repo);

  const handler = createRequestHandler({
    config,
    logger: new StructuredLogger('error'),
    repo,
    faceProvider: new LocalNodeFaceProvider(),
    storageProvider: new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes),
    notifier: new WhatsAppBusinessNotifier(config),
  });

  // 1. Public self-registration (no JWT header required)
  const pubRes = await invokeRouter(handler, 'POST', '/api/public/candidates/register', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      full_name: 'Aarav Sharma',
      email: 'aarav.sharma@example.com',
      phone: '+91 9876543210',
      position_applied: 'Full Stack Developer',
      current_address: 'Sector 62, Noida, UP',
      date_of_birth: '1999-05-14',
      photoBase64: `data:image/png;base64,${EMBEDDED_FACE_PNG.toString('base64')}`,
      supportingDocFilename: 'aarav_id.pdf',
    }),
  });
  assert.equal(pubRes.status, 201);
  assert.equal(pubRes.json.full_name, 'Aarav Sharma');
  assert.equal(pubRes.json.position_applied, 'Full Stack Developer');
  assert.equal(pubRes.json.has_embedding, true);
  assert.ok(String(pubRes.json.confirmationMessage).includes('BUDDY shortlisted candidate registration'));

  // 2. Google Form webhook format using Google Form question titles
  const hookRes = await invokeRouter(handler, 'POST', '/api/integrations/google-form-webhook', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      'Full Name': 'Neha Verma',
      'Email Address': 'neha.verma@example.com',
      'Mobile Number': '+971 50 123 4567',
      'Applied Position / Post': 'React.js Developer',
      'Current Address': 'Dubai Marina',
      'Date of Birth': '2000-08-22',
    }),
  });
  assert.equal(hookRes.status, 201);
  assert.equal(hookRes.json.full_name, 'Neha Verma');
  assert.equal(hookRes.json.position_applied, 'React.js Developer');

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('4-Step Interview Student Confirmation Auto-Creates Offer Letter on Step 4', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-confirm-'));
  const config = loadConfig();
  config.sqlitePath = path.join(tmpDir, 'test.db');
  config.storageLocalDir = path.join(tmpDir, 'uploads');

  const repo = new SqliteBiometricRepository(config.sqlitePath);
  await repo.init();
  await seedIfEmpty(repo);

  const handler = createRequestHandler({
    config,
    logger: new StructuredLogger('error'),
    repo,
    faceProvider: new LocalNodeFaceProvider(),
    storageProvider: new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes),
    notifier: new WhatsAppBusinessNotifier(config),
  });

  const login = await invokeRouter(handler, 'POST', '/api/auth/login', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@buddy.ai', password: 'Admin@123' }),
  });
  const token = String(login.json.token);

  const listBefore = await invokeRouter(handler, 'GET', '/api/confirmations', {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(listBefore.status, 200);
  const items = listBefore.json.items as Array<{ candidate: { id: string; full_name: string } }>;
  assert.ok(items.length >= 1);
  const candId = items[0].candidate.id;

  // Attach a resume and verify resume_url & detected_skills show up in confirmations payload
  const resumeTxt = Buffer.from('Priya Patel\nSkills: React TypeScript Node.js PostgreSQL', 'utf8');
  const attachRes = await invokeRouter(handler, 'POST', `/api/candidates/${candId}/resume`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      fileBase64: `data:text/plain;base64,${resumeTxt.toString('base64')}`,
      filename: 'priya_resume.txt',
      mimeType: 'text/plain',
    }),
  });
  assert.equal(attachRes.status, 200);
  assert.ok(String(attachRes.json.resumeUrl).startsWith('/uploads/resumes/'));

  const listAfterAttach = await invokeRouter(handler, 'GET', '/api/confirmations', {
    headers: { authorization: `Bearer ${token}` },
  });
  const attachedItem = (
    listAfterAttach.json.items as Array<{
      candidate: { id: string };
      profileExtras?: { resume_url: string | null; detected_skills: string[] };
    }>
  ).find((x) => x.candidate.id === candId);
  assert.ok(attachedItem?.profileExtras?.resume_url?.startsWith('/uploads/resumes/'));
  assert.ok(attachedItem?.profileExtras?.detected_skills.includes('React'));

  // Reject out-of-order Step 3 before Step 1
  const outOfOrder = await invokeRouter(handler, 'POST', `/api/confirmations/${candId}/step`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ step: 3 }),
  });
  assert.equal(outOfOrder.status, 400);

  // Confirm Steps 1 -> 2 -> 3 -> 4
  for (const step of [1, 2, 3, 4] as const) {
    const res = await invokeRouter(handler, 'POST', `/api/confirmations/${candId}/step`, {
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        step,
        department: 'AI Platform',
        annual_ctc: 'INR 18,00,000 per annum',
        joining_date: '2026-12-15',
        work_location: 'Bengaluru // HQ',
      }),
    });
    assert.equal(res.status, 200);
    if (step < 4) {
      assert.equal(res.json.offerAutoCreated, false);
    } else {
      assert.equal(res.json.offerAutoCreated, true);
      const entry = res.json.entry as {
        candidate: { check_in_status: string };
        offerLetter: { offer_code: string; letter_text: string; annual_ctc: string } | null;
      };
      assert.equal(entry.candidate.check_in_status, 'completed');
      assert.ok(entry.offerLetter && entry.offerLetter.offer_code.startsWith('OFR-'));
      assert.ok(entry.offerLetter?.letter_text.includes('INR 18,00,000 per annum'));
    }
  }

  // Send offer via WhatsApp
  const sendRes = await invokeRouter(handler, 'POST', `/api/confirmations/${candId}/send-offer`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ channel: 'whatsapp' }),
  });
  assert.equal(sendRes.status, 200);

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
