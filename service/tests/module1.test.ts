import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { test } from 'node:test';
import { loadConfig } from '../src/config/env.ts';
import { StructuredLogger } from '../src/utils/logger.ts';
import { SqliteBiometricRepository } from '../src/repositories/sqlite.repository.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import { LocalNodeFaceProvider } from '../src/providers/face.provider.ts';
import { LocalDiskStorageProvider, stripExifMetadata } from '../src/providers/storage.provider.ts';
import { WhatsAppBusinessNotifier } from '../src/providers/notifier.provider.ts';
import { createRequestHandler } from '../src/http/router.ts';

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea73581840000000049454e44ae426082',
  'hex'
);

function invokeRouter(
  handler: ReturnType<typeof createRequestHandler>,
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: Buffer | string } = {}
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter() as unknown as Parameters<typeof handler>[0];
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost:4000', ...(opts.headers ?? {}) };
    (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: '127.0.0.1' };
    req.destroy = () => req;

    const chunks: Buffer[] = [];
    let status = 200;
    const headers: Record<string, string> = {};

    const res = new EventEmitter() as unknown as Parameters<typeof handler>[1];
    res.setHeader = (k: string, v: string | number | readonly string[]) => {
      headers[k.toLowerCase()] = String(v);
      return res;
    };
    res.writeHead = (code: number, hdrs?: Record<string, string>) => {
      status = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = v;
      }
      return res;
    };
    res.write = (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: Buffer | string) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      let json: Record<string, unknown> = {};
      if ((headers['content-type'] ?? '').includes('application/json')) {
        json = JSON.parse(text) as Record<string, unknown>;
      }
      resolve({ status, json, text });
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

test('Module 1: Auth, Seed, Employee Enroll, Candidate Notify, EXIF Strip & Metrics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-m1-'));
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

  // 1. Health & Metrics
  const health = await invokeRouter(handler, 'GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');

  const prom = await invokeRouter(handler, 'GET', '/metrics');
  assert.equal(prom.status, 200);
  assert.match(prom.text, /buddy_http_requests_total/);

  // 2. Unauthorized access rejected
  const unauth = await invokeRouter(handler, 'GET', '/api/employees');
  assert.equal(unauth.status, 401);

  // 3. Login as admin
  const login = await invokeRouter(handler, 'POST', '/api/auth/login', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@buddy.ai', password: 'Admin@123' }),
  });
  assert.equal(login.status, 200);
  const token = String(login.json.token);

  // 4. Create & enroll employee without exposing raw embedding
  const createEmp = await invokeRouter(handler, 'POST', '/api/employees', {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      employee_code: 'EMP-9901',
      full_name: 'Nadia Al-Mansoori',
      email: 'nadia@buddy.ai',
      phone: '+971 50 555 1234',
      department: 'Computer Vision',
    }),
  });
  assert.equal(createEmp.status, 201);
  assert.equal((createEmp.json as { face_embedding?: unknown }).face_embedding, undefined);

  const enrollEmp = await invokeRouter(handler, 'POST', `/api/employees/${createEmp.json.id}/enroll`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ imageBase64: `data:image/png;base64,${TINY_PNG.toString('base64')}` }),
  });
  assert.equal(enrollEmp.status, 200);
  assert.equal((enrollEmp.json.employee as { has_embedding: boolean }).has_embedding, true);

  // 5. Notify seeded candidate
  const candList = await invokeRouter(handler, 'GET', '/api/candidates', {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(candList.status, 200);
  const items = candList.json.items as Array<{ id: string }>;
  assert.ok(items.length >= 6);

  const notifyRes = await invokeRouter(handler, 'POST', `/api/candidates/${items[0].id}/notify`, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ template: 'come_in', channel: 'whatsapp' }),
  });
  assert.equal(notifyRes.status, 200);
  assert.equal((notifyRes.json.candidate as { check_in_status: string }).check_in_status, 'notified');

  // 6. Verify JPEG EXIF APP1 stripper drops EXIF marker
  const fakeJpegWithExif = Buffer.concat([
    Buffer.from([0xff, 0xd8]), // SOI
    Buffer.from([0xff, 0xe1, 0x00, 0x06, 0x45, 0x78, 0x69, 0x66]), // APP1 EXIF
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]), // SOS + EOI
  ]);
  const stripped = stripExifMetadata(fakeJpegWithExif, 'image/jpeg');
  assert.equal(stripped.includes(Buffer.from('Exif')), false);

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
