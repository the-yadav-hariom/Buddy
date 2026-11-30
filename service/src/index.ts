import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config/env.ts';
import { StructuredLogger } from './utils/logger.ts';
import { SqliteBiometricRepository } from './repositories/sqlite.repository.ts';
import { PgVectorRepository } from './repositories/pg.repository.ts';
import type { BiometricRepository } from './repositories/types.ts';
import { seedIfEmpty } from './db/seed.ts';
import { createFaceProvider } from './providers/face.provider.ts';
import { createStorageProvider } from './providers/storage.provider.ts';
import { createNotifier } from './providers/notifier.provider.ts';
import { RecognitionService } from './services/recognition.service.ts';
import { RealtimeGateway } from './realtime/wsGateway.ts';
import { RtspWorker } from './workers/rtsp.worker.ts';
import { createRequestHandler } from './http/router.ts';

export async function bootstrap() {
  const config = loadConfig();
  const logger = new StructuredLogger(config.logLevel);

  const repo: BiometricRepository =
    config.dbDriver === 'postgres'
      ? new PgVectorRepository(config.databaseUrl)
      : new SqliteBiometricRepository(config.sqlitePath);

  await repo.init();
  await seedIfEmpty(repo);

  const faceProvider = createFaceProvider(config);
  const storageProvider = createStorageProvider(config);
  const notifier = createNotifier(config);

  const wsGateway = new RealtimeGateway(logger);
  const recognition = new RecognitionService({
    config,
    repo,
    faceProvider,
    storageProvider,
    logger,
    publisher: wsGateway,
  });
  wsGateway.attachRecognitionService(recognition);
  await recognition.ensureCache();

  const requestHandler = createRequestHandler({
    config,
    logger,
    repo,
    faceProvider,
    storageProvider,
    notifier,
    recognition,
  });

  const server = http.createServer(requestHandler);
  wsGateway.attachToServer(server);

  const rtspWorker = new RtspWorker(logger, recognition);
  if (config.rtspCameras.length > 0) {
    rtspWorker.start(
      config.rtspCameras.map((url, idx) => ({ cameraId: `CAM-RTSP-0${idx + 1}`, rtspUrl: url })),
      config.rtspFps
    );
  }

  // Periodic privacy retention sweep (every 6 hours)
  const retentionTimer = setInterval(() => {
    repo.purgeExpiredBiometrics(config.candidatePurgeHoursAfterInterview).catch((err) => {
      logger.warn('Retention purge error', { err: String(err) });
    });
  }, 6 * 3600 * 1000);
  retentionTimer.unref();

  return { config, logger, repo, server, recognition, wsGateway, rtspWorker };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  bootstrap()
    .then(({ config, logger, server }) => {
      server.listen(config.port, config.host, () => {
        logger.info('BUDDY Biometric Service started', {
          url: `http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`,
          dbDriver: config.dbDriver,
          faceProvider: config.faceProvider,
        });
      });
    })
    .catch((err) => {
      console.error('Fatal startup error:', err);
      process.exit(1);
    });
}
