import { spawn } from 'node:child_process';
/**
 * Optional RTSP/IP Camera ingestion worker using ffmpeg to sample JPEG frames at N fps.
 */
export class RtspWorker {
    procs = [];
    logger;
    recognition;
    constructor(logger, recognition) {
        this.logger = logger;
        this.recognition = recognition;
    }
    start(cameraEntries, fps = 4) {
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
                proc.stdout?.on('data', (data) => {
                    chunkBuf = Buffer.concat([chunkBuf, data]);
                    const soi = chunkBuf.indexOf(Buffer.from([0xff, 0xd8]));
                    const eoi = chunkBuf.indexOf(Buffer.from([0xff, 0xd9]), soi + 2);
                    if (soi !== -1 && eoi !== -1) {
                        const jpeg = chunkBuf.subarray(soi, eoi + 2);
                        chunkBuf = chunkBuf.subarray(eoi + 2);
                        this.recognition.processFrame({ cameraId: entry.cameraId, imageBuffer: jpeg, source: 'rtsp' }).catch(() => { });
                    }
                });
                proc.on('error', (err) => {
                    this.logger.warn('RTSP worker failed to spawn ffmpeg', { cameraId: entry.cameraId, err: err.message });
                });
                this.procs.push(proc);
            }
            catch (err) {
                this.logger.warn('RTSP worker init skipped', { cameraId: entry.cameraId, err: String(err) });
            }
        }
    }
    stop() {
        for (const p of this.procs) {
            if (!p.killed)
                p.kill();
        }
    }
}
