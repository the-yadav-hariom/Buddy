import type { AppConfig } from '../config/env.ts';
import type { FaceProvider, BoundingBox } from '../providers/face.provider.ts';
import type { StorageProvider } from '../providers/storage.provider.ts';
import type { BiometricRepository, EmbeddingCandidateEntry } from '../repositories/types.ts';
import { metrics, type StructuredLogger } from '../utils/logger.ts';
import { classifyDistance, cosineDistance } from '../utils/vectorMath.ts';

export interface OverlayDetection {
  trackKey: string;
  category: 'employee' | 'candidate' | 'uncertain' | 'unknown';
  subjectId?: string;
  code: string;
  label: string;
  subtitle: string;
  bbox: BoundingBox;
  cosineDistance: number;
  confidence: number;
  qualityScore: number;
  livenessScore: number;
  statusText: string;
  cooldownRemainingMinutes?: number;
}

export interface RecognitionEventPublisher {
  emit(event: string, payload: unknown): void;
}

export interface FrameProcessResult {
  cameraId: string;
  dropped: boolean;
  reason?: string;
  latencyMs: number;
  overlays: OverlayDetection[];
  eventsEmitted: string[];
}

export class RecognitionService {
  private readonly config: AppConfig;
  private readonly repo: BiometricRepository;
  private readonly faceProvider: FaceProvider;
  private readonly storageProvider: StorageProvider;
  private readonly logger: StructuredLogger;
  private readonly publisher?: RecognitionEventPublisher;

  private embeddingCache: EmbeddingCandidateEntry[] = [];
  private cacheLoaded = false;
  private readonly busyCameras = new Set<string>();
  private readonly shortTermTrack = new Map<string, number>();

  constructor(deps: {
    config: AppConfig;
    repo: BiometricRepository;
    faceProvider: FaceProvider;
    storageProvider: StorageProvider;
    logger: StructuredLogger;
    publisher?: RecognitionEventPublisher;
  }) {
    this.config = deps.config;
    this.repo = deps.repo;
    this.faceProvider = deps.faceProvider;
    this.storageProvider = deps.storageProvider;
    this.logger = deps.logger;
    this.publisher = deps.publisher;
  }

  invalidateCache(): void {
    this.cacheLoaded = false;
    this.embeddingCache = [];
  }

  async ensureCache(): Promise<EmbeddingCandidateEntry[]> {
    if (!this.cacheLoaded) {
      this.embeddingCache = await this.repo.getAllActiveEmbeddings();
      this.cacheLoaded = true;
    }
    return this.embeddingCache;
  }

  getHealthMetrics(): { p50: number; p95: number; cachedEmbeddings: number } {
    const { p50, p95 } = metrics.getPercentiles();
    return { p50, p95, cachedEmbeddings: this.embeddingCache.length };
  }

  private isOnShortTermTrackCooldown(cameraId: string, subjectKey: string): boolean {
    const key = `${cameraId}:${subjectKey}`;
    const last = this.shortTermTrack.get(key);
    const now = Date.now();
    if (last && now - last < this.config.trackingCooldownSeconds * 1000) {
      return true;
    }
    this.shortTermTrack.set(key, now);
    return false;
  }

  async processFrame(input: {
    cameraId: string;
    imageBuffer: Buffer;
    source?: 'webcam' | 'rtsp' | 'upload';
  }): Promise<FrameProcessResult> {
    const startMs = performance.now();

    // Non-blocking backpressure: drop frame immediately if camera pipeline is busy
    if (this.busyCameras.has(input.cameraId)) {
      metrics.framesDroppedTotal += 1;
      return {
        cameraId: input.cameraId,
        dropped: true,
        reason: 'pipeline_busy',
        latencyMs: 0,
        overlays: [],
        eventsEmitted: [],
      };
    }

    this.busyCameras.add(input.cameraId);
    const overlays: OverlayDetection[] = [];
    const eventsEmitted: string[] = [];

    try {
      const faces = await this.faceProvider.embed(input.imageBuffer);
      const gallery = await this.ensureCache();

      for (const face of faces) {
        if (face.quality_score < this.config.minQuality) {
          continue;
        }

        let bestEntry: EmbeddingCandidateEntry | null = null;
        let bestDist = Infinity;

        for (const entry of gallery) {
          const dist = cosineDistance(face.embedding, entry.embedding);
          if (dist < bestDist) {
            bestDist = dist;
            bestEntry = entry;
          }
        }

        const band = bestEntry
          ? classifyDistance(bestDist, this.config.matchThreshold, this.config.unknownThreshold)
          : 'unknown';

        const confidence = bestEntry ? Number(Math.max(0, Math.min(0.999, 1 - bestDist * 0.5)).toFixed(3)) : 0;

        if (band === 'match' && bestEntry) {
          if (bestEntry.subjectType === 'employee') {
            const overlay = await this.handleEmployeeMatch({
              cameraId: input.cameraId,
              entry: bestEntry,
              distance: bestDist,
              confidence,
              bbox: face.bbox,
              qualityScore: face.quality_score,
              livenessScore: face.liveness_score,
              imageBuffer: input.imageBuffer,
              eventsEmitted,
            });
            overlays.push(overlay);
          } else {
            const overlay = await this.handleCandidateMatch({
              cameraId: input.cameraId,
              entry: bestEntry,
              distance: bestDist,
              confidence,
              bbox: face.bbox,
              qualityScore: face.quality_score,
              livenessScore: face.liveness_score,
              eventsEmitted,
            });
            overlays.push(overlay);
          }
        } else if (band === 'uncertain' && bestEntry) {
          overlays.push({
            trackKey: `uncertain:${bestEntry.id}`,
            category: 'uncertain',
            subjectId: bestEntry.id,
            code: bestEntry.code,
            label: `Uncertain (${bestEntry.fullName}?)`,
            subtitle: 'Borderline distance — manual review',
            bbox: face.bbox,
            cosineDistance: bestDist,
            confidence,
            qualityScore: face.quality_score,
            livenessScore: face.liveness_score,
            statusText: 'Uncertain Band',
          });
        } else {
          const overlay = await this.handleUnknownFace({
            cameraId: input.cameraId,
            embedding: face.embedding,
            distance: Number.isFinite(bestDist) ? bestDist : 0.65,
            bbox: face.bbox,
            qualityScore: face.quality_score,
            livenessScore: face.liveness_score,
            imageBuffer: input.imageBuffer,
            eventsEmitted,
          });
          overlays.push(overlay);
        }
      }

      const latencyMs = Number((performance.now() - startMs).toFixed(1));
      metrics.framesProcessedTotal += 1;
      metrics.recordLatency(latencyMs);

      this.publisher?.emit('overlay', {
        cameraId: input.cameraId,
        timestamp: new Date().toISOString(),
        latencyMs,
        overlays,
      });

      if (eventsEmitted.length > 0) {
        const stats = await this.repo.getStatsToday();
        this.publisher?.emit('stats:update', stats);
      }

      return {
        cameraId: input.cameraId,
        dropped: false,
        latencyMs,
        overlays,
        eventsEmitted,
      };
    } finally {
      this.busyCameras.delete(input.cameraId);
    }
  }

  private async handleEmployeeMatch(params: {
    cameraId: string;
    entry: EmbeddingCandidateEntry;
    distance: number;
    confidence: number;
    bbox: BoundingBox;
    qualityScore: number;
    livenessScore: number;
    imageBuffer: Buffer;
    eventsEmitted: string[];
  }): Promise<OverlayDetection> {
    const latest = await this.repo.getLatestAttendanceForEmployee(params.entry.id);
    const gapMs = this.config.attendanceCheckoutGapHours * 3600 * 1000;
    const nowMs = Date.now();
    let statusText = 'In Facility';
    let cooldownRemainingMinutes = 0;

    const shouldSkipTracking = this.isOnShortTermTrackCooldown(params.cameraId, `emp:${params.entry.id}`);

    if (!latest || latest.status === 'checked_out') {
      if (!shouldSkipTracking) {
        const snap = await this.storageProvider.saveImage(params.imageBuffer, 'snapshots', params.entry.code);
        const log = await this.repo.createAttendanceCheckIn({
          employee_id: params.entry.id,
          match_confidence: params.confidence,
          cosine_distance: params.distance,
          snapshot_url: snap.url,
          camera_id: params.cameraId,
        });
        statusText = 'Checked In';
        params.eventsEmitted.push('detection:employee');
        this.publisher?.emit('detection:employee', {
          action: 'check_in',
          cameraId: params.cameraId,
          employeeId: params.entry.id,
          employeeCode: params.entry.code,
          fullName: params.entry.fullName,
          department: params.entry.departmentOrPosition,
          confidence: params.confidence,
          cosineDistance: params.distance,
          livenessScore: params.livenessScore,
          attendanceLogId: log.id,
          timestamp: log.check_in_at,
        });
      }
      cooldownRemainingMinutes = Math.round(gapMs / 60000);
    } else {
      const elapsedMs = nowMs - new Date(latest.check_in_at).getTime();
      if (elapsedMs >= gapMs && !shouldSkipTracking) {
        const updated = await this.repo.updateAttendanceCheckOut(latest.id, params.confidence, params.distance);
        statusText = 'Checked Out';
        params.eventsEmitted.push('detection:employee');
        this.publisher?.emit('detection:employee', {
          action: 'check_out',
          cameraId: params.cameraId,
          employeeId: params.entry.id,
          employeeCode: params.entry.code,
          fullName: params.entry.fullName,
          department: params.entry.departmentOrPosition,
          confidence: params.confidence,
          cosineDistance: params.distance,
          livenessScore: params.livenessScore,
          attendanceLogId: updated?.id ?? latest.id,
          timestamp: updated?.check_out_at ?? new Date().toISOString(),
        });
      } else {
        cooldownRemainingMinutes = Math.max(0, Math.round((gapMs - elapsedMs) / 60000));
        statusText = 'In Facility (Cooldown)';
      }
    }

    return {
      trackKey: `emp:${params.entry.id}`,
      category: 'employee',
      subjectId: params.entry.id,
      code: params.entry.code,
      label: `${params.entry.fullName} (${params.entry.code})`,
      subtitle: params.entry.departmentOrPosition,
      bbox: params.bbox,
      cosineDistance: params.distance,
      confidence: params.confidence,
      qualityScore: params.qualityScore,
      livenessScore: params.livenessScore,
      statusText,
      cooldownRemainingMinutes,
    };
  }

  private async handleCandidateMatch(params: {
    cameraId: string;
    entry: EmbeddingCandidateEntry;
    distance: number;
    confidence: number;
    bbox: BoundingBox;
    qualityScore: number;
    livenessScore: number;
    eventsEmitted: string[];
  }): Promise<OverlayDetection> {
    const cand = await this.repo.getCandidateById(params.entry.id);
    let statusText = cand?.check_in_status ?? 'waiting';

    if (cand && (cand.check_in_status === 'registered' || cand.check_in_status === 'notified')) {
      const nextStatus = cand.check_in_status === 'notified' ? 'checked_in' : 'waiting';
      await this.repo.updateCandidate(cand.id, {
        check_in_status: nextStatus,
        check_in_at: nextStatus === 'checked_in' ? new Date().toISOString() : cand.check_in_at,
      });
      statusText = nextStatus;
      this.invalidateCache();
    }

    if (!this.isOnShortTermTrackCooldown(params.cameraId, `cand:${params.entry.id}`)) {
      params.eventsEmitted.push('detection:candidate');
      this.publisher?.emit('detection:candidate', {
        cameraId: params.cameraId,
        candidateId: params.entry.id,
        candidateCode: params.entry.code,
        fullName: params.entry.fullName,
        position: params.entry.departmentOrPosition,
        tokenCode: cand?.access_token_code ?? null,
        status: statusText,
        confidence: params.confidence,
        cosineDistance: params.distance,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      trackKey: `cand:${params.entry.id}`,
      category: 'candidate',
      subjectId: params.entry.id,
      code: params.entry.code,
      label: `${params.entry.fullName} (${params.entry.code})`,
      subtitle: params.entry.departmentOrPosition,
      bbox: params.bbox,
      cosineDistance: params.distance,
      confidence: params.confidence,
      qualityScore: params.qualityScore,
      livenessScore: params.livenessScore,
      statusText,
    };
  }

  private async handleUnknownFace(params: {
    cameraId: string;
    embedding: number[];
    distance: number;
    bbox: BoundingBox;
    qualityScore: number;
    livenessScore: number;
    imageBuffer: Buffer;
    eventsEmitted: string[];
  }): Promise<OverlayDetection> {
    const snap = await this.storageProvider.saveImage(params.imageBuffer, 'snapshots', `UNK_${params.cameraId}`);
    const { record, isNewCluster } = await this.repo.createOrClusterUnknown({
      embedding: params.embedding,
      snapshot_url: snap.url,
      camera_id: params.cameraId,
      clusterThreshold: this.config.unknownThreshold,
      retentionDays: this.config.unknownRetentionDays,
    });

    if (isNewCluster || !this.isOnShortTermTrackCooldown(params.cameraId, `unk:${record.id}`)) {
      params.eventsEmitted.push('detection:unknown');
      this.publisher?.emit('detection:unknown', {
        cameraId: params.cameraId,
        unknownId: record.id,
        clusterCode: record.cluster_code,
        snapshotUrl: record.snapshot_url,
        seenCount: record.seen_count,
        cosineDistance: params.distance,
        timestamp: record.last_seen_at,
      });
    }

    return {
      trackKey: `unk:${record.id}`,
      category: 'unknown',
      subjectId: record.id,
      code: record.cluster_code,
      label: `UNKNOWN ${record.cluster_code}`,
      subtitle: `Seen ${record.seen_count}x today`,
      bbox: params.bbox,
      cosineDistance: params.distance,
      confidence: Number((1 - Math.min(1, params.distance) * 0.5).toFixed(3)),
      qualityScore: params.qualityScore,
      livenessScore: params.livenessScore,
      statusText: 'Action Required',
    };
  }
}
