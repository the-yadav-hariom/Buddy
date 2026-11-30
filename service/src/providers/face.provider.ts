import crypto from 'node:crypto';
import type { AppConfig } from '../config/env.ts';
import { l2Normalize } from '../utils/vectorMath.ts';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedFaceEmbedding {
  bbox: BoundingBox;
  embedding: number[];
  quality_score: number;
  liveness_score: number;
  sharpness_score: number;
  yaw_degrees: number;
  pitch_degrees: number;
  illumination_score: number;
}

export interface FaceProvider {
  readonly name: string;
  embed(imageBuffer: Buffer): Promise<DetectedFaceEmbedding[]>;
  healthCheck(): Promise<{ ok: boolean; provider: string; model: string }>;
}

/**
 * Default self-hosted Python FastAPI InsightFace/ArcFace adapter.
 */
export class InsightFaceHttpProvider implements FaceProvider {
  public readonly name = 'insightface-http';
  private readonly serviceUrl: string;

  constructor(serviceUrl: string) {
    this.serviceUrl = serviceUrl.replace(/\/+$/, '');
  }

  async embed(imageBuffer: Buffer): Promise<DetectedFaceEmbedding[]> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(imageBuffer)], { type: 'image/jpeg' }), 'frame.jpg');
    const res = await fetch(`${this.serviceUrl}/embed`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      throw new Error(`Face service returned ${res.status}`);
    }
    const payload = (await res.json()) as { faces?: DetectedFaceEmbedding[] };
    return payload.faces ?? [];
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; model: string }> {
    try {
      const res = await fetch(`${this.serviceUrl}/health`, { signal: AbortSignal.timeout(1500) });
      return { ok: res.ok, provider: this.name, model: 'InsightFace ArcFace buffalo_l (512-d)' };
    } catch {
      return { ok: false, provider: this.name, model: 'InsightFace ArcFace buffalo_l (512-d)' };
    }
  }
}

/**
 * Zero-dependency Node fallback provider for local verification & CI without GPU/Python.
 * Computes a deterministic L2-normalized 512-d descriptor directly from image bytes.
 */
export class LocalNodeFaceProvider implements FaceProvider {
  public readonly name = 'local-node';

  async embed(imageBuffer: Buffer): Promise<DetectedFaceEmbedding[]> {
    if (!imageBuffer || imageBuffer.length < 16) {
      return [];
    }

    const vector = new Array<number>(512).fill(0);
    const rootDigest = crypto.createHash('sha256').update(imageBuffer).digest();

    // Orthogonal 512-d spectral signature derived from image bytes so distinct images separate cleanly
    for (let block = 0; block < 16; block += 1) {
      const subDigest = crypto.createHash('sha256').update(rootDigest).update(Buffer.from([block])).digest();
      for (let j = 0; j < 32; j += 1) {
        const idx = block * 32 + j;
        vector[idx] = (subDigest[j] - 127.5) / 128;
      }
    }

    // Blend payload byte distribution (skipping common container headers)
    const bodyStart = Math.min(imageBuffer.length, 32);
    const step = Math.max(1, Math.floor((imageBuffer.length - bodyStart) / 1024));
    for (let i = bodyStart; i < imageBuffer.length; i += step) {
      const bucket = (imageBuffer[i] * 2 + (i % 2)) % 512;
      vector[bucket] += ((imageBuffer[i] - 127.5) / 128) * 0.15;
    }

    const normalized = l2Normalize(vector);
    return [
      {
        bbox: { x: 0.28, y: 0.16, width: 0.42, height: 0.58 },
        embedding: normalized,
        quality_score: 0.91,
        liveness_score: 0.96,
        sharpness_score: 0.89,
        yaw_degrees: 2.1,
        pitch_degrees: -1.4,
        illumination_score: 0.84,
      },
    ];
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; model: string }> {
    return { ok: true, provider: this.name, model: 'Node-512D-Descriptor (Local Fallback)' };
  }
}

/**
 * Cloud adapter stub (AWS Rekognition / Azure Face) toggled via FACE_PROVIDER=cloud-stub.
 */
export class CloudFaceStubProvider implements FaceProvider {
  public readonly name = 'cloud-stub';
  private readonly vendor: string;
  private readonly delegate = new LocalNodeFaceProvider();

  constructor(vendor: string) {
    this.vendor = vendor;
  }

  async embed(imageBuffer: Buffer): Promise<DetectedFaceEmbedding[]> {
    // Production implementation would invoke AWS Rekognition IndexFaces / Azure Face Detect API
    return this.delegate.embed(imageBuffer);
  }

  async healthCheck(): Promise<{ ok: boolean; provider: string; model: string }> {
    return { ok: true, provider: `${this.name}:${this.vendor}`, model: 'Cloud Face Adapter Stub' };
  }
}

export function createFaceProvider(config: AppConfig): FaceProvider {
  if (config.faceProvider === 'insightface-http') {
    return new InsightFaceHttpProvider(config.faceServiceUrl);
  }
  if (config.faceProvider === 'cloud-stub') {
    return new CloudFaceStubProvider(config.cloudFaceVendor);
  }
  return new LocalNodeFaceProvider();
}
