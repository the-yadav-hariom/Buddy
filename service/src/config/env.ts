import path from 'node:path';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  companyName: string;
  corsOrigins: string[];
  logLevel: string;
  jwtSecret: string;
  jwtExpiresInSeconds: number;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  dbDriver: 'postgres' | 'sqlite';
  databaseUrl: string;
  sqlitePath: string;
  faceProvider: 'insightface-http' | 'local-node' | 'cloud-stub';
  faceServiceUrl: string;
  cloudFaceVendor: string;
  matchThreshold: number;
  unknownThreshold: number;
  minFaceSize: number;
  minQuality: number;
  attendanceCheckoutGapHours: number;
  trackingCooldownSeconds: number;
  storageProvider: 'local' | 's3-stub';
  storageLocalDir: string;
  maxUploadBytes: number;
  unknownRetentionDays: number;
  candidatePurgeHoursAfterInterview: number;
  notifierProvider: 'whatsapp' | 'smtp-stub' | 'sms-stub';
  whatsappApiUrl: string;
  whatsappPhoneNumberId: string;
  whatsappAccessToken: string;
  rtspCameras: string[];
  rtspFps: number;
}

function numEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid numeric environment variable ${key}=${raw}`);
  }
  return parsed;
}

export function loadConfig(): AppConfig {
  const dbDriverRaw = process.env.DB_DRIVER ?? 'sqlite';
  if (dbDriverRaw !== 'postgres' && dbDriverRaw !== 'sqlite') {
    throw new Error(`Invalid DB_DRIVER: ${dbDriverRaw}`);
  }

  const faceProviderRaw = process.env.FACE_PROVIDER ?? 'local-node';
  if (
    faceProviderRaw !== 'insightface-http' &&
    faceProviderRaw !== 'local-node' &&
    faceProviderRaw !== 'cloud-stub'
  ) {
    throw new Error(`Invalid FACE_PROVIDER: ${faceProviderRaw}`);
  }

  const storageRaw = process.env.STORAGE_PROVIDER ?? 'local';
  if (storageRaw !== 'local' && storageRaw !== 's3-stub') {
    throw new Error(`Invalid STORAGE_PROVIDER: ${storageRaw}`);
  }

  const notifierRaw = process.env.NOTIFIER_PROVIDER ?? 'whatsapp';
  if (notifierRaw !== 'whatsapp' && notifierRaw !== 'smtp-stub' && notifierRaw !== 'sms-stub') {
    throw new Error(`Invalid NOTIFIER_PROVIDER: ${notifierRaw}`);
  }

  const matchThreshold = numEnv('MATCH_THRESHOLD', 0.38);
  const unknownThreshold = numEnv('UNKNOWN_THRESHOLD', 0.52);
  if (matchThreshold >= unknownThreshold) {
    throw new Error('MATCH_THRESHOLD must be strictly less than UNKNOWN_THRESHOLD');
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: numEnv('PORT', 4000),
    host: process.env.HOST ?? '0.0.0.0',
    companyName: process.env.COMPANY_NAME ?? 'BUDDY Enterprise',
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    logLevel: process.env.LOG_LEVEL ?? 'info',
    jwtSecret: process.env.JWT_SECRET ?? 'dev-buddy-super-secret-change-in-production-32chars',
    jwtExpiresInSeconds: numEnv('JWT_EXPIRES_SECONDS', 43200),
    rateLimitWindowMs: numEnv('RATE_LIMIT_WINDOW_MS', 60000),
    rateLimitMax: numEnv('RATE_LIMIT_MAX', 300),
    dbDriver: dbDriverRaw,
    databaseUrl: process.env.DATABASE_URL ?? 'postgresql://buddy:buddy_secret@localhost:5432/buddy_biometrics',
    sqlitePath: path.resolve(process.cwd(), process.env.SQLITE_PATH ?? './data/buddy.db'),
    faceProvider: faceProviderRaw,
    faceServiceUrl: process.env.FACE_SERVICE_URL ?? 'http://localhost:8000',
    cloudFaceVendor: process.env.CLOUD_FACE_VENDOR ?? 'aws-rekognition',
    matchThreshold,
    unknownThreshold,
    minFaceSize: numEnv('MIN_FACE_SIZE', 48),
    minQuality: numEnv('MIN_QUALITY', 0.65),
    attendanceCheckoutGapHours: numEnv('ATTENDANCE_CHECKOUT_GAP_HOURS', 4),
    trackingCooldownSeconds: numEnv('TRACKING_COOLDOWN_SECONDS', 30),
    storageProvider: storageRaw,
    storageLocalDir: path.resolve(process.cwd(), process.env.STORAGE_LOCAL_DIR ?? './uploads'),
    maxUploadBytes: numEnv('MAX_UPLOAD_BYTES', 5 * 1024 * 1024),
    unknownRetentionDays: numEnv('UNKNOWN_RETENTION_DAYS', 30),
    candidatePurgeHoursAfterInterview: numEnv('CANDIDATE_PURGE_HOURS_AFTER_INTERVIEW', 24),
    notifierProvider: notifierRaw,
    whatsappApiUrl: process.env.WHATSAPP_API_URL ?? 'https://graph.facebook.com/v20.0',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '100492819201',
    whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? 'demo-whatsapp-cloud-token',
    rtspCameras: (process.env.RTSP_CAMERAS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    rtspFps: numEnv('RTSP_FPS', 4),
  };
}
