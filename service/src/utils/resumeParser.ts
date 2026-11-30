import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { detectImageMimeType } from '../providers/storage.provider.ts';

const SKILL_KEYWORDS = [
  'React', 'TypeScript', 'Node.js', 'Python', 'FastAPI', 'PyTorch', 'OpenCV',
  'InsightFace', 'PostgreSQL', 'pgvector', 'Docker', 'Kubernetes', 'AWS', 'Go',
  'Tailwind', 'GraphQL', 'Redis', 'Computer Vision', 'Machine Learning', 'SQL',
];

export interface ResumeParseResult {
  filename: string;
  sizeBytes: number;
  sha256: string;
  extractedText: string;
  detected: {
    full_name: string;
    email: string;
    phone: string;
    position_applied: string;
    skills: string[];
  };
  caughtPhotoBuffer: Buffer | null;
  caughtPhotoMime: 'image/jpeg' | 'image/png' | 'image/webp' | null;
}

function extractFromDocx(buffer: Buffer): { text: string; photo: Buffer | null; photoMime: 'image/jpeg' | 'image/png' | 'image/webp' | null } {
  let text = '';
  let photo: Buffer | null = null;
  let photoMime: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;

  try {
    let offset = 0;
    while (offset + 30 < buffer.length) {
      if (buffer.readUInt32LE(offset) !== 0x04034b50) {
        offset += 1;
        continue;
      }
      const compression = buffer.readUInt16LE(offset + 8);
      const compSize = buffer.readUInt32LE(offset + 18);
      const nameLen = buffer.readUInt16LE(offset + 26);
      const extraLen = buffer.readUInt16LE(offset + 28);
      const fileName = buffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
      const dataStart = offset + 30 + nameLen + extraLen;
      const dataEnd = dataStart + compSize;

      if (compSize > 0 && dataEnd <= buffer.length) {
        const raw = buffer.subarray(dataStart, dataEnd);
        const entryBuf = compression === 8 ? zlib.inflateRawSync(raw) : raw;

        if (fileName === 'word/document.xml') {
          text = entryBuf.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        } else if (fileName.startsWith('word/media/') && !photo) {
          const mime = detectImageMimeType(entryBuf);
          if (mime && entryBuf.length >= 256) {
            photo = Buffer.from(entryBuf);
            photoMime = mime;
          }
        }
      }
      offset = Math.max(offset + 1, dataEnd);
    }
  } catch {
    // ignore malformed zip entries
  }

  return { text, photo, photoMime };
}

function extractEmbeddedPhotoFromPdf(buffer: Buffer): { photo: Buffer | null; photoMime: 'image/jpeg' | 'image/png' | null } {
  // Scan for embedded JPEG (FF D8 FF ... FF D9) inside PDF streams
  let idx = 0;
  while (idx < buffer.length - 16) {
    const start = buffer.indexOf(Buffer.from([0xff, 0xd8, 0xff]), idx);
    if (start === -1) break;
    const end = buffer.indexOf(Buffer.from([0xff, 0xd9]), start + 3);
    if (end !== -1 && end - start > 512 && end - start < 4 * 1024 * 1024) {
      const candidate = Buffer.from(buffer.subarray(start, end + 2));
      if (detectImageMimeType(candidate) === 'image/jpeg') {
        return { photo: candidate, photoMime: 'image/jpeg' };
      }
    }
    idx = start + 3;
  }

  // Fallback scan for embedded PNG (89 50 4E 47 ... IEND)
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pngEnd = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const pStart = buffer.indexOf(pngSig);
  if (pStart !== -1) {
    const pEnd = buffer.indexOf(pngEnd, pStart + 8);
    if (pEnd !== -1 && pEnd - pStart > 64) {
      return { photo: Buffer.from(buffer.subarray(pStart, pEnd + 8)), photoMime: 'image/png' };
    }
  }

  return { photo: null, photoMime: null };
}

function extractTextFromPdf(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const pieces: string[] = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      const tokens = inflated.match(/\(([^()\\]{2,200})\)/g);
      if (tokens) pieces.push(...tokens.map((t: string) => t.slice(1, -1)));
    } catch {
      // non-deflate or image stream
    }
  }

  if (pieces.length === 0) {
    const literalTokens = raw.match(/\(([^()\\]{3,160})\)/g);
    if (literalTokens) {
      pieces.push(
        ...literalTokens.map((t: string) => t.slice(1, -1)).filter((s: string) => /[a-zA-Z0-9@._+\s]{3,}/.test(s))
      );
    }
  }

  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

export function parseResumeDocument(buffer: Buffer, originalName: string, mimeType = ''): ResumeParseResult {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const lowerName = originalName.toLowerCase();

  let extractedText = '';
  let caughtPhotoBuffer: Buffer | null = null;
  let caughtPhotoMime: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;

  const directMime = detectImageMimeType(buffer);
  if (directMime) {
    caughtPhotoBuffer = buffer;
    caughtPhotoMime = directMime;
  } else if (lowerName.endsWith('.docx') || mimeType.includes('wordprocessingml')) {
    const docx = extractFromDocx(buffer);
    extractedText = docx.text;
    caughtPhotoBuffer = docx.photo;
    caughtPhotoMime = docx.photoMime;
  } else if (lowerName.endsWith('.pdf') || mimeType.includes('pdf')) {
    extractedText = extractTextFromPdf(buffer);
    const pdfImg = extractEmbeddedPhotoFromPdf(buffer);
    caughtPhotoBuffer = pdfImg.photo;
    caughtPhotoMime = pdfImg.photoMime;
  } else {
    extractedText = buffer.toString('utf8').replace(/[^\x20-\x7E\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const combined = `${originalName.replace(/[_.-]/g, ' ')} ${extractedText}`;
  const lower = combined.toLowerCase();

  const emailMatch = combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = combined.match(/(?:\+971|\+1|\+44|\+91|\+\d{1,3})[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/);
  const skills = SKILL_KEYWORDS.filter((sk) => lower.includes(sk.toLowerCase()));

  let position = 'Senior Software Engineer';
  if (lower.includes('vision') || lower.includes('pytorch') || lower.includes('opencv')) {
    position = 'Computer Vision Engineer';
  } else if (lower.includes('kubernetes') || lower.includes('sre') || lower.includes('cloud')) {
    position = 'Principal Cloud / SRE Architect';
  } else if (lower.includes('react') || lower.includes('typescript') || lower.includes('node')) {
    position = 'Senior Full Stack Engineer';
  }

  let detectedName = '';
  const lines = buffer
    .toString('utf8')
    .split(/\r?\n/)
    .map((l: string) => l.trim())
    .filter((l: string) => l.length > 3 && l.length < 48);
  for (const line of lines.slice(0, 6)) {
    if (/^[A-Z][a-z]+(?:\s+[A-Z][a-z.-]+){1,2}$/.test(line) && !line.includes('@') && !/resume|cv/i.test(line)) {
      detectedName = line;
      break;
    }
  }
  if (!detectedName) {
    const clean = originalName.replace(/\.[^.]+$/, '').replace(/resume|cv|photo|\d{4}/gi, '').replace(/[_-]+/g, ' ').trim();
    if (clean.split(/\s+/).length >= 2) {
      detectedName = clean
        .split(/\s+/)
        .slice(0, 3)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    }
  }

  return {
    filename: originalName,
    sizeBytes: buffer.length,
    sha256,
    extractedText: extractedText.slice(0, 3000),
    detected: {
      full_name: detectedName,
      email: emailMatch?.[0] ?? '',
      phone: phoneMatch?.[0]?.trim() ?? '',
      position_applied: position,
      skills,
    },
    caughtPhotoBuffer,
    caughtPhotoMime,
  };
}
