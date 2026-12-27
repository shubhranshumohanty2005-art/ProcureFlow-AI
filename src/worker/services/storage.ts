import type { Env } from '../env.ts';
import { checkRateLimit } from '../middleware/rateLimit.ts';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const DEFAULT_KV_DAILY_WRITE_LIMIT = 900; // Safely below Cloudflare KV free 1,000 writes/day limit
export const KV_PROPAGATION_RETRY_DELAYS_MS = [150, 400, 900] as const;

export const ALLOWED_UPLOAD_TYPES: Record<string, readonly string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
};

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.php',
  '.py',
]);

export class StorageError extends Error {
  constructor(
    public readonly code:
      | 'FILE_TOO_LARGE'
      | 'INVALID_FILE_TYPE'
      | 'STORAGE_DAILY_LIMIT'
      | 'STORAGE_UNAVAILABLE'
      | 'INVALID_KEY',
    message: string,
    public readonly status: 400 | 413 | 415 | 429 | 503 = 400,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export interface StoredObjectMeta {
  key: string;
  size: number;
  contentType: string;
}

export interface StorageGetOptions {
  /** Retry delays to tolerate Cloudflare KV global eventual consistency (propagation delay). */
  retryDelaysMs?: readonly number[];
}

export interface StorageService {
  readonly backend: 'kv' | 'memory';
  put(
    key: string,
    data: ArrayBuffer | Uint8Array | string,
    contentType: string,
  ): Promise<StoredObjectMeta>;
  get(
    key: string,
    opts?: StorageGetOptions,
  ): Promise<{ body: ArrayBuffer; contentType: string } | null>;
  delete(key: string): Promise<void>;
  head(key: string, opts?: StorageGetOptions): Promise<StoredObjectMeta | null>;
}

interface KvStoredMetadata {
  contentType: string;
  size: number;
  updatedAt: string;
}

function toBytes(data: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return data;
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[/\\]/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, 'file')
    .slice(0, 120);
  return cleaned || 'file.bin';
}

export function validateUpload(params: {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}): { safeName: string; normalizedMime: string } {
  const safeName = sanitizeFileName(params.fileName);
  const lowerName = safeName.toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : '';

  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    throw new StorageError(
      'INVALID_FILE_TYPE',
      `File extension "${ext}" is not permitted for security reasons.`,
      415,
    );
  }

  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    throw new StorageError('INVALID_FILE_TYPE', 'Uploaded file cannot be empty.', 400);
  }

  if (params.sizeBytes > MAX_UPLOAD_BYTES) {
    throw new StorageError(
      'FILE_TOO_LARGE',
      `File exceeds maximum allowed size of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      413,
    );
  }

  const normalizedMime = params.contentType.split(';')[0]!.trim().toLowerCase();
  const allowedExts = ALLOWED_UPLOAD_TYPES[normalizedMime];
  if (!allowedExts) {
    throw new StorageError(
      'INVALID_FILE_TYPE',
      `Unsupported file type "${normalizedMime || 'unknown'}". Allowed: PDF, PNG, JPG, WEBP, TXT, CSV, DOCX, XLSX.`,
      415,
    );
  }

  if (ext && !allowedExts.includes(ext)) {
    throw new StorageError(
      'INVALID_FILE_TYPE',
      `File extension "${ext}" does not match declared MIME type "${normalizedMime}".`,
      415,
    );
  }

  return { safeName, normalizedMime };
}

function parseDailyWriteLimit(raw?: string): number {
  const n = Number.parseInt(raw ?? '', 10);
  if (Number.isFinite(n) && n > 0 && n <= 980) return n;
  return DEFAULT_KV_DAILY_WRITE_LIMIT;
}

function isQuotaLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('limit') ||
    msg.includes('quota') ||
    msg.includes('exceeded') ||
    msg.includes('too many requests')
  );
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function assertValidKey(key: string): void {
  if (!key || key.length > 512 || key.includes('..') || key.includes('\0')) {
    throw new StorageError('INVALID_KEY', 'Invalid storage object key', 400);
  }
}

class KVStorageService implements StorageService {
  readonly backend = 'kv' as const;

  constructor(
    private readonly kv: KVNamespace,
    private readonly d1?: D1Database,
    private readonly dailyWriteLimit = DEFAULT_KV_DAILY_WRITE_LIMIT,
  ) {}

  private async reserveDailyQuota(op: 'writes' | 'deletes'): Promise<void> {
    if (!this.d1 || typeof this.d1.prepare !== 'function') return;
    const dayKey = new Date().toISOString().slice(0, 10);
    const res = await checkRateLimit(this.d1, `kv:${op}:${dayKey}`, this.dailyWriteLimit, 86_400);
    if (!res.allowed) {
      throw new StorageError(
        'STORAGE_DAILY_LIMIT',
        `Daily Cloudflare KV ${op === 'writes' ? 'upload' : 'delete'} limit reached (${this.dailyWriteLimit}/day on free plan). Try again after 00:00 UTC.`,
        429,
      );
    }
  }

  async put(
    key: string,
    data: ArrayBuffer | Uint8Array | string,
    contentType: string,
  ): Promise<StoredObjectMeta> {
    assertValidKey(key);
    const bytes = toBytes(data);
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new StorageError(
        'FILE_TOO_LARGE',
        `File exceeds maximum allowed size of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
        413,
      );
    }

    await this.reserveDailyQuota('writes');

    const metadata: KvStoredMetadata = {
      contentType,
      size: bytes.byteLength,
      updatedAt: new Date().toISOString(),
    };

    try {
      await this.kv.put(key, bytes.slice().buffer as ArrayBuffer, { metadata });
      return { key, size: bytes.byteLength, contentType };
    } catch (err) {
      if (isQuotaLimitError(err)) {
        throw new StorageError(
          'STORAGE_DAILY_LIMIT',
          'Cloudflare KV daily write quota reached on the free plan. Please try again after 00:00 UTC.',
          429,
        );
      }
      throw new StorageError(
        'STORAGE_UNAVAILABLE',
        'Persistent file storage is temporarily unavailable. Please retry shortly.',
        503,
      );
    }
  }

  async get(
    key: string,
    opts?: StorageGetOptions,
  ): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    assertValidKey(key);
    const delays = opts?.retryDelaysMs ?? KV_PROPAGATION_RETRY_DELAYS_MS;

    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        const res = await this.kv.getWithMetadata<KvStoredMetadata>(key, {
          type: 'arrayBuffer',
        });
        if (res.value !== null) {
          return {
            body: res.value,
            contentType: res.metadata?.contentType ?? 'application/octet-stream',
          };
        }
      } catch (err) {
        if (isQuotaLimitError(err)) {
          throw new StorageError(
            'STORAGE_DAILY_LIMIT',
            'Cloudflare KV daily read quota reached on the free plan. Please try again after 00:00 UTC.',
            429,
          );
        }
        if (attempt === delays.length) {
          throw new StorageError(
            'STORAGE_UNAVAILABLE',
            'Failed to read file from persistent storage. Please retry.',
            503,
          );
        }
      }

      const delayMs = delays[attempt];
      if (delayMs !== undefined) {
        await sleep(delayMs);
      }
    }

    return null;
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    await this.reserveDailyQuota('deletes');
    try {
      await this.kv.delete(key);
    } catch (err) {
      if (isQuotaLimitError(err)) {
        throw new StorageError(
          'STORAGE_DAILY_LIMIT',
          'Cloudflare KV daily delete quota reached on the free plan. Please try again after 00:00 UTC.',
          429,
        );
      }
      throw new StorageError(
        'STORAGE_UNAVAILABLE',
        'Failed to delete file from persistent storage.',
        503,
      );
    }
  }

  async head(key: string, opts?: StorageGetOptions): Promise<StoredObjectMeta | null> {
    const obj = await this.get(key, opts);
    if (!obj) return null;
    return { key, size: obj.body.byteLength, contentType: obj.contentType };
  }
}

const memoryStore = new Map<string, { body: Uint8Array; contentType: string }>();

class MemoryStorageService implements StorageService {
  readonly backend = 'memory' as const;

  async put(
    key: string,
    data: ArrayBuffer | Uint8Array | string,
    contentType: string,
  ): Promise<StoredObjectMeta> {
    assertValidKey(key);
    const bytes = toBytes(data);
    if (bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new StorageError(
        'FILE_TOO_LARGE',
        `File exceeds maximum allowed size of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
        413,
      );
    }
    memoryStore.set(key, { body: bytes.slice(), contentType });
    return { key, size: bytes.byteLength, contentType };
  }

  async get(key: string): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    assertValidKey(key);
    const entry = memoryStore.get(key);
    if (!entry) return null;
    return { body: entry.body.slice().buffer as ArrayBuffer, contentType: entry.contentType };
  }

  async delete(key: string): Promise<void> {
    assertValidKey(key);
    memoryStore.delete(key);
  }

  async head(key: string): Promise<StoredObjectMeta | null> {
    assertValidKey(key);
    const entry = memoryStore.get(key);
    if (!entry) return null;
    return { key, size: entry.body.byteLength, contentType: entry.contentType };
  }
}

export function isPersistentStorage(env: Env): boolean {
  return env.STORAGE_BACKEND === 'kv' && Boolean(env.FILES_KV);
}

export function getStorage(env: Env): StorageService {
  if (isPersistentStorage(env)) {
    return new KVStorageService(
      env.FILES_KV!,
      env.DB,
      parseDailyWriteLimit(env.KV_DAILY_WRITE_LIMIT),
    );
  }
  return new MemoryStorageService();
}

export function canAccessFileRecord(params: {
  fileOrgId: string;
  fileUploadedBy: string;
  allowedRolesJson: string;
  callerOrgId: string;
  callerUserId: string;
  callerRole: string;
}): boolean {
  // Strict multi-tenant isolation
  if (params.fileOrgId !== params.callerOrgId) return false;
  if (params.callerRole === 'admin') return true;
  if (params.fileUploadedBy === params.callerUserId) return true;
  try {
    const allowed = JSON.parse(params.allowedRolesJson) as unknown;
    return Array.isArray(allowed) && allowed.includes(params.callerRole);
  } catch {
    return false;
  }
}
