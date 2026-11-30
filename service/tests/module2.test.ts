import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config/env.ts';
import { StructuredLogger } from '../src/utils/logger.ts';
import { classifyDistance, cosineDistance, l2Normalize } from '../src/utils/vectorMath.ts';
import { SqliteBiometricRepository } from '../src/repositories/sqlite.repository.ts';
import { seedIfEmpty } from '../src/db/seed.ts';
import { LocalNodeFaceProvider, type FaceProvider } from '../src/providers/face.provider.ts';
import { LocalDiskStorageProvider } from '../src/providers/storage.provider.ts';
import { RecognitionService, type RecognitionEventPublisher } from '../src/services/recognition.service.ts';

const FIXTURE_EMP_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001449444154789c63f8cfc0c0c0f09f818101001d1603fd89643a490000000049454e44ae426082',
  'hex'
);

const FIXTURE_UNKNOWN_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001449444154789c63606060f8ffff3f03030300180201f93d8c4c110000000049454e44ae426082',
  'hex'
);

test('Module 2 Unit: Vector normalization, cosine distance & threshold bands', () => {
  const v1 = l2Normalize([3, 4, 0, 0]);
  const v2 = l2Normalize([3, 4, 0, 0]);
  const v3 = l2Normalize([0, 0, 3, 4]);

  assert.equal(cosineDistance(v1, v2), 0);
  assert.equal(cosineDistance(v1, v3), 1);
  assert.equal(classifyDistance(0.18, 0.38, 0.52), 'match');
  assert.equal(classifyDistance(0.45, 0.38, 0.52), 'uncertain');
  assert.equal(classifyDistance(0.61, 0.38, 0.52), 'unknown');
});

test('Module 2 Integration: Enroll -> Recognize -> Check-In -> Cooldown & Unknown Clustering', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-m2-'));
  const config = loadConfig();
  config.sqlitePath = path.join(tmpDir, 'test.db');
  config.storageLocalDir = path.join(tmpDir, 'uploads');
  config.trackingCooldownSeconds = 60;

  const repo = new SqliteBiometricRepository(config.sqlitePath);
  await repo.init();
  await seedIfEmpty(repo);

  const faceProvider = new LocalNodeFaceProvider();
  const storageProvider = new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes);
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const publisher: RecognitionEventPublisher = {
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };

  const recognition = new RecognitionService({
    config,
    repo,
    faceProvider,
    storageProvider,
    logger: new StructuredLogger('error'),
    publisher,
  });

  // 1. Enroll new employee with fixture image
  const emp = await repo.createEmployee({
    employee_code: 'EMP-7001',
    full_name: 'Tariq Al-Nuaimi',
    email: 'tariq@buddy.ai',
    phone: '+971 50 700 1000',
    department: 'Robotics',
  });
  const faces = await faceProvider.embed(FIXTURE_EMP_PNG);
  await repo.saveEmployeeEmbedding(emp.id, faces[0].embedding, '/uploads/employees/EMP-7001.png');
  recognition.invalidateCache();

  // 2. Process frame -> matches EMP-7001 and creates check-in
  const res1 = await recognition.processFrame({ cameraId: 'CAM-01', imageBuffer: FIXTURE_EMP_PNG, source: 'webcam' });
  assert.equal(res1.dropped, false);
  assert.equal(res1.overlays.length, 1);
  assert.equal(res1.overlays[0].category, 'employee');
  assert.equal(res1.overlays[0].code, 'EMP-7001');
  assert.ok(res1.eventsEmitted.includes('detection:employee'));

  const logsAfterFirst = await repo.listAttendance({ employeeId: emp.id });
  assert.equal(logsAfterFirst.length, 1);
  assert.equal(logsAfterFirst[0].status, 'checked_in');

  // 3. Second frame inside cooldown -> does not duplicate check-in
  const res2 = await recognition.processFrame({ cameraId: 'CAM-01', imageBuffer: FIXTURE_EMP_PNG, source: 'webcam' });
  assert.equal(res2.overlays[0].statusText, 'In Facility (Cooldown)');
  const logsAfterSecond = await repo.listAttendance({ employeeId: emp.id });
  assert.equal(logsAfterSecond.length, 1);

  // 4. Unknown face -> creates single cluster, repeated frame increments seen_count without duplicating row
  const unkRes1 = await recognition.processFrame({ cameraId: 'CAM-02', imageBuffer: FIXTURE_UNKNOWN_PNG, source: 'webcam' });
  assert.equal(unkRes1.overlays[0].category, 'unknown');
  const unknowns1 = await repo.listUnknownDetections('new');
  const matchingCluster = unknowns1.find((u) => u.cluster_code === unkRes1.overlays[0].code);
  assert.ok(matchingCluster);
  assert.equal(matchingCluster.seen_count, 1);

  await recognition.processFrame({ cameraId: 'CAM-02', imageBuffer: FIXTURE_UNKNOWN_PNG, source: 'webcam' });
  const unknowns2 = await repo.listUnknownDetections('new');
  const updatedCluster = unknowns2.find((u) => u.id === matchingCluster.id);
  assert.equal(updatedCluster?.seen_count, 2);

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Module 2 Backpressure: Drops overlapping frames when camera pipeline is busy', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-m2-bp-'));
  const config = loadConfig();
  config.sqlitePath = path.join(tmpDir, 'test.db');
  config.storageLocalDir = path.join(tmpDir, 'uploads');

  const repo = new SqliteBiometricRepository(config.sqlitePath);
  await repo.init();

  const slowFaceProvider: FaceProvider = {
    name: 'slow-mock',
    async embed(buf) {
      await new Promise((r) => setTimeout(r, 80));
      return new LocalNodeFaceProvider().embed(buf);
    },
    async healthCheck() {
      return { ok: true, provider: 'slow-mock', model: 'mock' };
    },
  };

  const recognition = new RecognitionService({
    config,
    repo,
    faceProvider: slowFaceProvider,
    storageProvider: new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes),
    logger: new StructuredLogger('error'),
  });

  const p1 = recognition.processFrame({ cameraId: 'CAM-BP', imageBuffer: FIXTURE_EMP_PNG });
  const p2 = recognition.processFrame({ cameraId: 'CAM-BP', imageBuffer: FIXTURE_EMP_PNG });
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(r1.dropped, false);
  assert.equal(r2.dropped, true);
  assert.equal(r2.reason, 'pipeline_busy');

  await repo.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
