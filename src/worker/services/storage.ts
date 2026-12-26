import type { Env } from '../env.ts';

export interface StoredObjectMeta {
  key: string;
  size: number;
  contentType: string;
}

export interface StorageService {
  put(key: string, data: ArrayBuffer | Uint8Array | string, contentType: string): Promise<StoredObjectMeta>;
  get(key: string): Promise<{ body: ArrayBuffer; contentType: string } | null>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<StoredObjectMeta | null>;
}

class R2StorageService implements StorageService {
  constructor(private readonly bucket: R2Bucket) {}

  async put(
    key: string,
    data: ArrayBuffer | Uint8Array | string,
    contentType: string,
  ): Promise<StoredObjectMeta> {
    const body = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    await this.bucket.put(key, body, {
      httpMetadata: { contentType },
    });
    const size = body instanceof ArrayBuffer ? body.byteLength : body.byteLength;
    return { key, size, contentType };
  }

  async get(key: string): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    const body = await obj.arrayBuffer();
    return { body, contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream' };
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async head(key: string): Promise<StoredObjectMeta | null> {
    const obj = await this.bucket.head(key);
    if (!obj) return null;
    return {
      key,
      size: obj.size,
      contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream',
    };
  }
}

const memoryStore = new Map<string, { body: Uint8Array; contentType: string }>();

class MemoryStorageService implements StorageService {
  async put(
    key: string,
    data: ArrayBuffer | Uint8Array | string,
    contentType: string,
  ): Promise<StoredObjectMeta> {
    const bytes =
      typeof data === 'string'
        ? new TextEncoder().encode(data)
        : data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : data;
    memoryStore.set(key, { body: bytes, contentType });
    return { key, size: bytes.byteLength, contentType };
  }

  async get(key: string): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    const entry = memoryStore.get(key);
    if (!entry) return null;
    return { body: entry.body.slice().buffer as ArrayBuffer, contentType: entry.contentType };
  }

  async delete(key: string): Promise<void> {
    memoryStore.delete(key);
  }

  async head(key: string): Promise<StoredObjectMeta | null> {
    const entry = memoryStore.get(key);
    if (!entry) return null;
    return { key, size: entry.body.byteLength, contentType: entry.contentType };
  }
}

export function getStorage(env: Env): StorageService {
  if (env.STORAGE_BACKEND === 'memory' || !env.BUCKET) {
    return new MemoryStorageService();
  }
  return new R2StorageService(env.BUCKET);
}
