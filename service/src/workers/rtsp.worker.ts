import { spawn, type ChildProcess } from 'node:child_process';
import type { StructuredLogger } from '../utils/logger.ts';
import type { RecognitionService } from '../services/recognition.service.ts';

/**
 * Optional RTSP/IP Camera ingestion worker using ffmpeg to sample JPEG frames at N fps.
 */
export class RtspWorker {
  private readonly procs: ChildProcess[] = [];
  private readonly logger: StructuredLogger;
  private readonly recognition: RecognitionService;

  constructor(logger: StructuredLogger, recognition: RecognitionService) {
    this.logger = logger;
    this.recognition = recognition;
  }

  start(cameraEntries: Array<{ cameraId: string; rtspUrl: string }>, fps = 4): void {
    for (const entry of cameraEntries) {
      try {
        const proc = spawn('ffmpeg', [
          '-rtsp_transport',
          'tcp',
          '-i',
          entry.rtspUrl,
          '-vf',
          `fps=${fps},scale=640:-1`,
          '-f',
          'image2pipe',
          '-vcodec',
          'mjpeg',
          'pipe:1',
        ]);

        let chunkBuf = Buffer.alloc(0);
        proc.stdout?.on('data', (data: Buffer) => {
          chunkBuf = Buffer.concat([chunkBuf, data]);
          const soi = chunkBuf.indexOf(Buffer.from([0xff, 0xd8]));
          const eoi = chunkBuf.indexOf(Buffer.from([0xff, 0xd9]), soi + 2);
          if (soi !== -1 && eoi !== -1) {
            const jpeg = chunkBuf.subarray(soi, eoi + 2);
            chunkBuf = chunkBuf.subarray(eoi + 2);
            this.recognition.processFrame({ cameraId: entry.cameraId, imageBuffer: jpeg, source: 'rtsp' }).catch(() => {});
          }
        });

        proc.on('error', (err: Error) => {
          this.logger.warn('RTSP worker failed to spawn ffmpeg', { cameraId: entry.cameraId, err: err.message });
        });

        this.procs.push(proc);
      } catch (err) {
        this.logger.warn('RTSP worker init skipped', { cameraId: entry.cameraId, err: String(err) });
      }
    }
  }

  stop(): void {
    for (const p of this.procs) {
      if (!p.killed) p.kill();
    }
  }
}
