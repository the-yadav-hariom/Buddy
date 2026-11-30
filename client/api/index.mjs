import os from 'node:os';
import path from 'node:path';
import { loadConfig } from './_service/config/env.js';
import { StructuredLogger } from './_service/utils/logger.js';
import { SqliteBiometricRepository } from './_service/repositories/sqlite.repository.js';
import { PgVectorRepository } from './_service/repositories/pg.repository.js';
import { seedIfEmpty } from './_service/db/seed.js';
import { createFaceProvider } from './_service/providers/face.provider.js';
import { createStorageProvider } from './_service/providers/storage.provider.js';
import { createNotifier } from './_service/providers/notifier.provider.js';
import { RecognitionService } from './_service/services/recognition.service.js';
import { createRequestHandler } from './_service/http/router.js';

let handlerPromise = null;

async function getHandler() {
  if (handlerPromise) return handlerPromise;
  handlerPromise = (async () => {
    const config = loadConfig();
    if (process.env.VERCEL === '1' || !process.env.SQLITE_PATH) {
      config.sqlitePath = process.env.SQLITE_PATH || path.join(os.tmpdir(), 'buddy.db');
      config.storageLocalDir = process.env.STORAGE_LOCAL_DIR || path.join(os.tmpdir(), 'buddy_uploads');
    }
    if (process.env.CORS_ORIGINS === undefined) {
      config.corsOrigins = ['*'];
    }

    const logger = new StructuredLogger(config.logLevel);
    const repo =
      config.dbDriver === 'postgres'
        ? new PgVectorRepository(config.databaseUrl)
        : new SqliteBiometricRepository(config.sqlitePath);

    await repo.init();
    await seedIfEmpty(repo);

    const faceProvider = createFaceProvider(config);
    const storageProvider = createStorageProvider(config);
    const notifier = createNotifier(config);
    const recognition = new RecognitionService({
      config,
      repo,
      faceProvider,
      storageProvider,
      logger,
    });
    await recognition.ensureCache();

    return createRequestHandler({
      config,
      logger,
      repo,
      faceProvider,
      storageProvider,
      notifier,
      recognition,
    });
  })();
  return handlerPromise;
}

export default async function handler(req, res) {
  const rawUrl = req.url || '/';
  const u = new URL(rawUrl, 'http://localhost');
  const vpath = u.searchParams.get('__buddyPath');
  if (vpath) {
    u.searchParams.delete('__buddyPath');
    const qs = u.searchParams.toString();
    const targetPath =
      u.pathname === '/api' || u.pathname === '/api/index' || u.pathname === '/api/index.mjs'
        ? vpath
        : u.pathname;
    req.url = qs ? `${targetPath}?${qs}` : targetPath;
  }
  const reqHandler = await getHandler();
  return reqHandler(req, res);
}
