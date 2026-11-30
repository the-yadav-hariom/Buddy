// Ambient Node.js 24+ declarations so TypeScript IDE & tsc --noEmit succeed
// with zero external @types/node installation required.

interface Buffer extends Uint8Array<ArrayBuffer> {
  toString(encoding?: string, start?: number, end?: number): string;
  write(str: string, offset?: number, length?: number, encoding?: string): number;
  indexOf(value: string | Uint8Array | number, byteOffset?: number, encoding?: string): number;
  subarray(start?: number, end?: number): Buffer;
  slice(start?: number, end?: number): Buffer;
  readUInt8(offset: number): number;
  readInt16BE(offset: number): number;
  readUInt16LE(offset: number): number;
  readUInt16BE(offset: number): number;
  readUInt32BE(offset: number): number;
  readUInt32LE(offset: number): number;
  writeUInt16BE(value: number, offset?: number): number;
  writeBigUInt64BE(value: bigint, offset?: number): number;
  readBigUInt64BE(offset?: number): bigint;
  equals(otherBuffer: Uint8Array): boolean;
}

declare function setInterval(handler: (...args: unknown[]) => void, timeout?: number): number & { unref(): void };

interface BufferConstructor {
  from(data: string, encoding?: string): Buffer;
  from(data: ArrayLike<number> | ArrayBufferLike | Uint8Array): Buffer;
  alloc(size: number, fill?: string | number | Uint8Array): Buffer;
  concat(list: ReadonlyArray<Uint8Array>, totalLength?: number): Buffer;
  isBuffer(obj: unknown): obj is Buffer;
}

declare var Buffer: BufferConstructor;

declare var process: {
  env: Record<string, string | undefined>;
  argv: string[];
  execPath: string;
  cwd(): string;
  exit(code?: number): never;
  on(event: string, listener: (...args: unknown[]) => void): void;
  nextTick(cb: () => void): void;
  hrtime?: { bigint(): bigint };
};

declare module 'node:fs' {
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export interface Stats {
    isDirectory(): boolean;
    isFile(): boolean;
    size: number;
  }
  export function existsSync(p: string): boolean;
  export function mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  export function readFileSync(p: string): Buffer;
  export function readFileSync(p: string, encoding: 'utf8' | 'utf-8' | 'latin1'): string;
  export function writeFileSync(p: string, data: string | Uint8Array): void;
  export function statSync(p: string): Stats;
  export function readdirSync(p: string, opts?: { withFileTypes?: boolean }): Dirent[];
  export function rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
  export function unlinkSync(p: string): void;
  export function createReadStream(p: string): { pipe(dest: unknown): unknown };
  const _default: {
    existsSync: typeof existsSync;
    mkdirSync: typeof mkdirSync;
    readFileSync: typeof readFileSync;
    writeFileSync: typeof writeFileSync;
    statSync: typeof statSync;
    readdirSync: typeof readdirSync;
    rmSync: typeof rmSync;
    unlinkSync: typeof unlinkSync;
    createReadStream: typeof createReadStream;
  };
  export default _default;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string): string;
  export function extname(p: string): string;
  export function normalize(p: string): string;
  export function relative(from: string, to: string): string;
  const _default: {
    join: typeof join;
    resolve: typeof resolve;
    dirname: typeof dirname;
    basename: typeof basename;
    extname: typeof extname;
    normalize: typeof normalize;
    relative: typeof relative;
  };
  export default _default;
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array): Hash;
    digest(encoding: 'hex' | 'base64'): string;
    digest(): Buffer;
  }
  export interface Hmac {
    update(data: string | Uint8Array): Hmac;
    digest(): Buffer;
    digest(encoding: 'hex' | 'base64url' | 'base64'): string;
  }
  export function createHash(alg: string): Hash;
  export function createHmac(alg: string, key: string | Uint8Array): Hmac;
  export function randomBytes(size: number): Buffer;
  export function randomUUID(): string;
  export function scryptSync(password: string, salt: string, keylen: number): Buffer;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  const _default: {
    createHash: typeof createHash;
    createHmac: typeof createHmac;
    randomBytes: typeof randomBytes;
    randomUUID: typeof randomUUID;
    scryptSync: typeof scryptSync;
    timingSafeEqual: typeof timingSafeEqual;
  };
  export default _default;
}

declare module 'node:sqlite' {
  export interface StatementSync {
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  }
  export class DatabaseSync {
    constructor(location: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}

declare module 'node:stream' {
  export interface Duplex {
    destroyed: boolean;
    on(event: string, listener: (...args: any[]) => void): this;
    write(chunk: string | Uint8Array): boolean;
    end(chunk?: string | Uint8Array): void;
    destroy(): void;
  }
}

declare module 'node:http' {
  import type { Duplex } from 'node:stream';
  export interface IncomingMessage {
    method?: string;
    url?: string;
    readableEnded?: boolean;
    body?: unknown;
    headers: {
      origin?: string;
      authorization?: string;
      host?: string;
      'content-type'?: string;
      'x-forwarded-for'?: string;
      'x-webhook-secret'?: string;
      [key: string]: string | string[] | undefined;
    };
    socket?: { remoteAddress?: string };
    on(event: 'data', listener: (chunk: Buffer) => void): this;
    on(event: 'end', listener: () => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    destroy(): void;
  }
  export interface ServerResponse {
    setHeader(name: string, value: string | number | readonly string[]): this;
    writeHead(statusCode: number, headers?: Record<string, string>): this;
    write(chunk: Buffer | string): boolean;
    end(chunk?: Buffer | string): this;
  }
  export interface Server {
    listen(port: number, host?: string, cb?: () => void): this;
    on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
    close(cb?: () => void): void;
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server;
  const _default: { createServer: typeof createServer };
  export default _default;
}

declare module 'node:url' {
  export class URL {
    pathname: string;
    searchParams: URLSearchParams;
    protocol: string;
    hostname: string;
    href: string;
    constructor(input: string, base?: string);
  }
  export function fileURLToPath(url: string): string;
  export function pathToFileURL(path: string): { href: string };
}

declare module 'node:zlib' {
  export function inflateSync(buf: Uint8Array): Buffer;
  export function inflateRawSync(buf: Uint8Array): Buffer;
  const _default: { inflateSync: typeof inflateSync; inflateRawSync: typeof inflateRawSync };
  export default _default;
}

declare module 'node:child_process' {
  export interface ChildProcess {
    killed: boolean;
    stdout: { on(event: 'data', cb: (chunk: Buffer) => void): void } | null;
    stderr: { on(event: 'data', cb: (chunk: Buffer) => void): void } | null;
    on(event: 'error', cb: (err: Error) => void): this;
    on(event: string, cb: (...args: unknown[]) => void): this;
    kill(signal?: string): boolean;
  }
  export function spawn(command: string, args: string[], opts?: Record<string, unknown>): ChildProcess;
}
