import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AppConfig } from '../config/env.ts';

export interface StoredFileResult {
  url: string;
  relativePath: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
}

export interface StorageProvider {
  saveImage(buffer: Buffer, folder: 'employees' | 'candidates' | 'snapshots', baseName: string): Promise<StoredFileResult>;
  saveDocument(buffer: Buffer, folder: 'resumes', baseName: string, originalName: string): Promise<StoredFileResult>;
  deleteImage(relativePath: string): Promise<void>;
}

export function detectImageMimeType(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Strips JPEG APP1 (EXIF/XMP) and APP13 metadata segments so sensitive GPS/camera EXIF
 * tags are removed before persisting biometric photos.
 */
export function stripExifMetadata(buffer: Buffer, mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): Buffer {
  if (mimeType !== 'image/jpeg') {
    return buffer;
  }
  const chunks: Buffer[] = [buffer.subarray(0, 2)]; // SOI 0xFFD8
  let offset = 2;

  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      // Start of Scan or EOI: copy rest intact
      chunks.push(buffer.subarray(offset));
      break;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const segmentEnd = offset + 2 + segmentLength;
    if (segmentEnd > buffer.length) {
      chunks.push(buffer.subarray(offset));
      break;
    }
    // Drop APP1 (0xE1 EXIF/XMP) and APP13 (0xED IPTC)
    if (marker !== 0xe1 && marker !== 0xed) {
      chunks.push(buffer.subarray(offset, segmentEnd));
    }
    offset = segmentEnd;
  }

  return Buffer.concat(chunks);
}

export class LocalDiskStorageProvider implements StorageProvider {
  private readonly rootDir: string;
  private readonly maxBytes: number;

  constructor(rootDir: string, maxBytes: number) {
    this.rootDir = rootDir;
    this.maxBytes = maxBytes;
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  async saveImage(
    buffer: Buffer,
    folder: 'employees' | 'candidates' | 'snapshots',
    baseName: string
  ): Promise<StoredFileResult> {
    if (buffer.length > this.maxBytes) {
      throw new Error(`Image exceeds maximum allowed size (${this.maxBytes} bytes)`);
    }
    const mimeType = detectImageMimeType(buffer);
    if (!mimeType) {
      throw new Error('Invalid image file type. Only JPEG, PNG, and WEBP are permitted.');
    }

    const cleanedBuffer = stripExifMetadata(buffer, mimeType);
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.${ext}`;
    const targetDir = path.join(this.rootDir, folder);
    fs.mkdirSync(targetDir, { recursive: true });

    const fullPath = path.join(targetDir, safeName);
    fs.writeFileSync(fullPath, cleanedBuffer);

    const sha256 = crypto.createHash('sha256').update(cleanedBuffer).digest('hex');
    const relativePath = `${folder}/${safeName}`;
    return {
      url: `/uploads/${relativePath}`,
      relativePath,
      sha256,
      mimeType,
      sizeBytes: cleanedBuffer.length,
    };
  }

  async saveDocument(
    buffer: Buffer,
    folder: 'resumes',
    baseName: string,
    originalName: string
  ): Promise<StoredFileResult> {
    if (buffer.length > this.maxBytes) {
      throw new Error(`Document exceeds maximum allowed size (${this.maxBytes} bytes)`);
    }
    const extRaw = path.extname(originalName).toLowerCase().replace('.', '');
    const allowedExt = ['pdf', 'txt', 'doc', 'docx', 'png', 'jpg', 'jpeg', 'webp'];
    const ext = allowedExt.includes(extRaw) ? extRaw : 'pdf';
    const mimeMap: Record<string, string> = {
      pdf: 'application/pdf',
      txt: 'text/plain; charset=utf-8',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
    };
    const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.${ext}`;
    const targetDir = path.join(this.rootDir, folder);
    fs.mkdirSync(targetDir, { recursive: true });
    const fullPath = path.join(targetDir, safeName);
    fs.writeFileSync(fullPath, buffer);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const relativePath = `${folder}/${safeName}`;
    return {
      url: `/uploads/${relativePath}`,
      relativePath,
      sha256,
      mimeType: mimeMap[ext] ?? 'application/octet-stream',
      sizeBytes: buffer.length,
    };
  }

  async deleteImage(relativePath: string): Promise<void> {
    const clean = path.normalize(relativePath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(this.rootDir, clean);
    if (fullPath.startsWith(this.rootDir) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
}

export class S3StorageStubProvider implements StorageProvider {
  private readonly localFallback: LocalDiskStorageProvider;

  constructor(rootDir: string, maxBytes: number) {
    this.localFallback = new LocalDiskStorageProvider(rootDir, maxBytes);
  }

  async saveImage(
    buffer: Buffer,
    folder: 'employees' | 'candidates' | 'snapshots',
    baseName: string
  ): Promise<StoredFileResult> {
    return this.localFallback.saveImage(buffer, folder, baseName);
  }

  async saveDocument(
    buffer: Buffer,
    folder: 'resumes',
    baseName: string,
    originalName: string
  ): Promise<StoredFileResult> {
    return this.localFallback.saveDocument(buffer, folder, baseName, originalName);
  }

  async deleteImage(relativePath: string): Promise<void> {
    return this.localFallback.deleteImage(relativePath);
  }
}

export function createStorageProvider(config: AppConfig): StorageProvider {
  if (config.storageProvider === 's3-stub') {
    return new S3StorageStubProvider(config.storageLocalDir, config.maxUploadBytes);
  }
  return new LocalDiskStorageProvider(config.storageLocalDir, config.maxUploadBytes);
}
