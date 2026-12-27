import { describe, expect, it, vi } from 'vitest';
import {
  MAX_UPLOAD_BYTES,
  StorageError,
  canAccessFileRecord,
  getStorage,
  isPersistentStorage,
  validateUpload,
} from '../../services/storage.ts';
import type { Env } from '../../env.ts';

function makeMockKv(initial: Record<string, { data: Uint8Array; metadata: Record<string, unknown> }> = {}) {
  const store = new Map(Object.entries(initial));
  const kv = {
    store,
    put: vi.fn(async (key: string, value: ArrayBuffer, opts?: { metadata?: Record<string, unknown> }) => {
      store.set(key, { data: new Uint8Array(value.slice(0)), metadata: opts?.metadata ?? {} });
    }),
    getWithMetadata: vi.fn(async (key: string) => {
      const entry = store.get(key);
      if (!entry) return { value: null, metadata: null };
      return { value: entry.data.slice().buffer as ArrayBuffer, metadata: entry.metadata };
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
  return kv as unknown as KVNamespace & {
    store: typeof store;
    put: ReturnType<typeof vi.fn>;
    getWithMetadata: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    AI: {} as Ai,
    ENVIRONMENT: 'production',
    APP_URL: 'https://procureflow-ai.codesentinel-app.workers.dev',
    DEMO_MODE: 'false',
    STORAGE_BACKEND: 'kv',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
    ...overrides,
  };
}

describe('Cloudflare KV persistent file storage', () => {
  it('detects persistent KV backend vs memory fallback', () => {
    const kv = makeMockKv();
    expect(isPersistentStorage(makeEnv({ STORAGE_BACKEND: 'kv', FILES_KV: kv }))).toBe(true);
    expect(isPersistentStorage(makeEnv({ STORAGE_BACKEND: 'kv', FILES_KV: undefined }))).toBe(false);
    expect(isPersistentStorage(makeEnv({ STORAGE_BACKEND: 'memory', FILES_KV: kv }))).toBe(false);
  });

  it('enforces 5 MB maximum upload size', () => {
    expect(() =>
      validateUpload({
        fileName: 'big.pdf',
        contentType: 'application/pdf',
        sizeBytes: MAX_UPLOAD_BYTES + 1,
      }),
    ).toThrow(StorageError);

    expect(
      validateUpload({
        fileName: 'exact.pdf',
        contentType: 'application/pdf',
        sizeBytes: MAX_UPLOAD_BYTES,
      }),
    ).toEqual({ safeName: 'exact.pdf', normalizedMime: 'application/pdf' });
  });

  it('validates MIME types and blocks dangerous extensions', () => {
    expect(() =>
      validateUpload({ fileName: 'xss.svg', contentType: 'image/svg+xml', sizeBytes: 100 }),
    ).toThrow(StorageError);
    expect(() =>
      validateUpload({ fileName: 'page.html', contentType: 'text/html', sizeBytes: 100 }),
    ).toThrow(StorageError);
    expect(() =>
      validateUpload({ fileName: 'fake.pdf', contentType: 'image/png', sizeBytes: 100 }),
    ).toThrow(StorageError);
    expect(
      validateUpload({ fileName: 'invoice scan.png', contentType: 'image/png', sizeBytes: 2048 }),
    ).toEqual({ safeName: 'invoice_scan.png', normalizedMime: 'image/png' });
  });

  it('enforces strict multi-tenant isolation and role access on downloads', () => {
    const base = {
      fileOrgId: 'org_acme',
      fileUploadedBy: 'usr_fin',
      allowedRolesJson: '["admin","finance","manager"]',
    };

    // Cross-tenant blocked even for admin
    expect(
      canAccessFileRecord({
        ...base,
        callerOrgId: 'org_nimbus',
        callerUserId: 'usr_nimbus_admin',
        callerRole: 'admin',
      }),
    ).toBe(false);

    // Same tenant unauthorized role blocked
    expect(
      canAccessFileRecord({
        ...base,
        callerOrgId: 'org_acme',
        callerUserId: 'usr_emp',
        callerRole: 'employee',
      }),
    ).toBe(false);

    // Same tenant allowed roles pass
    expect(
      canAccessFileRecord({
        ...base,
        callerOrgId: 'org_acme',
        callerUserId: 'usr_mgr',
        callerRole: 'manager',
      }),
    ).toBe(true);
    expect(
      canAccessFileRecord({
        ...base,
        callerOrgId: 'org_acme',
        callerUserId: 'usr_admin',
        callerRole: 'admin',
      }),
    ).toBe(true);
  });

  it('retries reads to handle KV global propagation delay', async () => {
    const kv = makeMockKv();
    const payload = new TextEncoder().encode('persistent-invoice-bytes').buffer;
    let calls = 0;
    kv.getWithMetadata.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return { value: null, metadata: null };
      return { value: payload, metadata: { contentType: 'application/pdf', size: payload.byteLength } };
    });

    const storage = getStorage(makeEnv({ FILES_KV: kv }));
    const res = await storage.get('org/org_acme/invoice/test.pdf', { retryDelaysMs: [1, 1] });
    expect(calls).toBe(2);
    expect(res).not.toBeNull();
    expect(res?.contentType).toBe('application/pdf');
    expect(new TextDecoder().decode(res!.body)).toBe('persistent-invoice-bytes');
  });

  it('translates KV daily write quota errors into clear STORAGE_DAILY_LIMIT errors', async () => {
    const kv = makeMockKv();
    kv.put.mockRejectedValue(new Error('429 KV daily limit exceeded'));

    const storage = getStorage(makeEnv({ FILES_KV: kv }));
    await expect(
      storage.put('org/org_acme/invoice/a.txt', 'hello', 'text/plain'),
    ).rejects.toMatchObject({
      code: 'STORAGE_DAILY_LIMIT',
      status: 429,
    });
  });

  it('stores and retrieves files via KVStorageService end-to-end', async () => {
    const kv = makeMockKv();
    const storage = getStorage(makeEnv({ FILES_KV: kv }));
    expect(storage.backend).toBe('kv');

    const meta = await storage.put('org/org_acme/general/f1.txt', 'hello-kv-world', 'text/plain');
    expect(meta.size).toBe(14);

    const read = await storage.get('org/org_acme/general/f1.txt', { retryDelaysMs: [0] });
    expect(read?.contentType).toBe('text/plain');
    expect(new TextDecoder().decode(read!.body)).toBe('hello-kv-world');

    await storage.delete('org/org_acme/general/f1.txt');
    const afterDelete = await storage.get('org/org_acme/general/f1.txt', { retryDelaysMs: [] });
    expect(afterDelete).toBeNull();
  });
});
