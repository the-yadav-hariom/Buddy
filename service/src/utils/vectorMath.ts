import crypto from 'node:crypto';

export function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
  }
  return Math.max(-1, Math.min(1, dot));
}

export function cosineDistance(a: number[], b: number[]): number {
  return Number((1 - cosineSimilarity(a, b)).toFixed(4));
}

export function deterministicEmbedding(seed: string, dims: number = 512): number[] {
  const vec = new Array<number>(dims);
  for (let i = 0; i < dims; i += 1) {
    const hash = crypto.createHash('sha256').update(`${seed}:${i}`).digest();
    vec[i] = hash.readInt16BE(0) / 32768;
  }
  return l2Normalize(vec);
}

export function classifyDistance(
  distance: number,
  matchThreshold: number,
  unknownThreshold: number
): 'match' | 'uncertain' | 'unknown' {
  if (distance <= matchThreshold) return 'match';
  if (distance <= unknownThreshold) return 'uncertain';
  return 'unknown';
}
