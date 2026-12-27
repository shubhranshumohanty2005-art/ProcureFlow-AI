import { describe, expect, it, vi } from 'vitest';
import {
  buildCacheKey,
  encodeRespCommand,
  getPublicCacheHealth,
  invalidateOrgCache,
  resolveRedisStatus,
  withCache,
  type RedisSocketFactory,
  type RedisSocketLike,
} from './redis-cache.ts';
import type { Env } from '../env.ts';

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

function createFakeRedisServer(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const commands: string[][] = [];
  const closedCount = { value: 0 };
  const tlsUsed: boolean[] = [];

  const factory: RedisSocketFactory = (_host, _port, useTls) => {
    tlsUsed.push(useTls);
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let pending = '';
    const replyQueue: string[] = [];
    let pullCtrl: ReadableStreamDefaultController<Uint8Array> | null = null;

    const flush = () => {
      while (pullCtrl && replyQueue.length > 0) {
        pullCtrl.enqueue(encoder.encode(replyQueue.shift()!));
      }
    };

    const handleCmd = (parts: string[]) => {
      commands.push(parts);
      const op = parts[0]?.toUpperCase();
      if (op === 'AUTH') {
        replyQueue.push('+OK\r\n');
      } else if (op === 'GET') {
        const val = store.get(parts[1] ?? '');
        if (val === undefined) {
          replyQueue.push('$-1\r\n');
        } else {
          const byteLen = encoder.encode(val).byteLength;
          replyQueue.push(`$${byteLen}\r\n${val}\r\n`);
        }
      } else if (op === 'SET') {
        store.set(parts[1] ?? '', parts[2] ?? '');
        replyQueue.push('+OK\r\n');
      } else if (op === 'DEL') {
        let count = 0;
        for (const key of parts.slice(1)) {
          if (store.delete(key)) count += 1;
        }
        replyQueue.push(`:${count}\r\n`);
      } else if (op === 'QUIT') {
        replyQueue.push('+OK\r\n');
      } else {
        replyQueue.push('-ERR unknown command\r\n');
      }
      flush();
    };

    const parseResp = () => {
      while (pending.startsWith('*')) {
        const firstCr = pending.indexOf('\r\n');
        if (firstCr === -1) return;
        const count = Number.parseInt(pending.slice(1, firstCr), 10);
        let pos = firstCr + 2;
        const parts: string[] = [];
        for (let i = 0; i < count; i++) {
          if (pending[pos] !== '$') return;
          const lenEnd = pending.indexOf('\r\n', pos);
          if (lenEnd === -1) return;
          const len = Number.parseInt(pending.slice(pos + 1, lenEnd), 10);
          pos = lenEnd + 2;
          if (pending.length < pos + len + 2) return;
          parts.push(pending.slice(pos, pos + len));
          pos += len + 2;
        }
        pending = pending.slice(pos);
        handleCmd(parts);
      }
    };

    const socket: RedisSocketLike = {
      readable: new ReadableStream<Uint8Array>({
        start(controller) {
          pullCtrl = controller;
        },
      }),
      writable: new WritableStream<Uint8Array>({
        write(chunk) {
          pending += decoder.decode(chunk);
          parseResp();
        },
      }),
      close: async () => {
        closedCount.value += 1;
      },
    };
    return socket;
  };

  return { store, commands, closedCount, tlsUsed, factory };
}

describe('Redis TCP cache client & TLS security guards', () => {
  it('enforces TLS in production and allows plaintext ONLY for local dev container', () => {
    // Production with REDIS_TLS=false MUST refuse
    expect(
      resolveRedisStatus(
        makeEnv({
          ENVIRONMENT: 'production',
          REDIS_HOST: 'redis-12345.c1.us-east-1.ec2.redns.redis-cloud.com',
          REDIS_PASSWORD: 'secret',
          REDIS_TLS: 'false',
        }),
      ).status,
    ).toEqual({ enabled: false, reason: 'tls_required_in_production' });

    // Dev with remote host and REDIS_TLS=false MUST refuse
    expect(
      resolveRedisStatus(
        makeEnv({
          ENVIRONMENT: 'development',
          REDIS_HOST: 'redis-12345.redis-cloud.com',
          REDIS_PASSWORD: 'secret',
          REDIS_TLS: 'false',
        }),
      ).status,
    ).toEqual({ enabled: false, reason: 'plaintext_blocked_remote' });

    // Local Docker dev container with REDIS_TLS=false is allowed
    const local = resolveRedisStatus(
      makeEnv({
        ENVIRONMENT: 'development',
        REDIS_HOST: 'redis',
        REDIS_PORT: '6379',
        REDIS_TLS: 'false',
      }),
    );
    expect(local.status).toEqual({
      enabled: true,
      mode: 'local_plaintext',
      hostScope: 'local',
    });

    // Production with TLS enabled and credentials is allowed
    const prodTls = resolveRedisStatus(
      makeEnv({
        ENVIRONMENT: 'production',
        REDIS_HOST: 'tls-redis.example.com',
        REDIS_PORT: '6380',
        REDIS_USERNAME: 'default',
        REDIS_PASSWORD: 'strong-password',
        REDIS_TLS: 'true',
      }),
    );
    expect(prodTls.status).toEqual({
      enabled: true,
      mode: 'tls',
      hostScope: 'remote',
    });
  });

  it('scopes cache keys by org, role, and userId and forbids sensitive resources', () => {
    expect(buildCacheKey({ orgId: 'org_acme', role: 'finance', resource: 'dashboard' })).toBe(
      'pf:v1:org_acme:finance:shared:dashboard',
    );
    expect(
      buildCacheKey({
        orgId: 'org_acme',
        role: 'employee',
        userId: 'usr_1',
        resource: 'my_requests',
      }),
    ).toBe('pf:v1:org_acme:employee:usr_1:my_requests');

    // Never allow caching OTP codes, tokens, passwords, or permission checks
    expect(() => buildCacheKey({ orgId: 'org_1', role: 'admin', resource: 'otp' })).toThrow();
    expect(() => buildCacheKey({ orgId: 'org_1', role: 'admin', resource: 'auth_token' })).toThrow();
    expect(() =>
      buildCacheKey({ orgId: 'org_1', role: 'admin', resource: 'permissions' }),
    ).toThrow();
    expect(() =>
      buildCacheKey({ orgId: 'org_1', role: 'admin', resource: 'dashboard\r\nFLUSHALL' }),
    ).toThrow();
  });

  it('encodes RESP2 commands with UTF-8 byte lengths', () => {
    expect(encodeRespCommand(['SET', 'k', '₹100', 'EX', '60'])).toBe(
      '*5\r\n$3\r\nSET\r\n$1\r\nk\r\n$6\r\n₹100\r\n$2\r\nEX\r\n$2\r\n60\r\n',
    );
  });

  it('caches misses, serves hits, isolates org/role, invalidates on mutation, and closes sockets', async () => {
    const fake = createFakeRedisServer();
    const env = makeEnv({
      ENVIRONMENT: 'development',
      REDIS_HOST: 'redis',
      REDIS_PORT: '6379',
      REDIS_TLS: 'false',
    });

    const loader = vi.fn(async () => ({ spendPaise: 12500000 }));

    // Miss -> loads from D1 & writes to Redis with EX TTL
    const first = await withCache(
      env,
      { orgId: 'org_acme', role: 'finance', resource: 'dashboard' },
      60,
      loader,
      { socketFactory: fake.factory },
    );
    expect(first.cached).toBe(false);
    expect(first.value.spendPaise).toBe(12500000);
    expect(loader).toHaveBeenCalledTimes(1);

    // Hit -> served from Redis without hitting D1 loader
    const second = await withCache(
      env,
      { orgId: 'org_acme', role: 'finance', resource: 'dashboard' },
      60,
      loader,
      { socketFactory: fake.factory },
    );
    expect(second.cached).toBe(true);
    expect(second.value.spendPaise).toBe(12500000);
    expect(loader).toHaveBeenCalledTimes(1);

    // Different org MUST miss (strict tenant isolation)
    const otherOrg = await withCache(
      env,
      { orgId: 'org_nimbus', role: 'finance', resource: 'dashboard' },
      60,
      async () => ({ spendPaise: 0 }),
      { socketFactory: fake.factory },
    );
    expect(otherOrg.cached).toBe(false);
    expect(otherOrg.value.spendPaise).toBe(0);

    // Invalidate org_acme dashboard -> org_nimbus stays intact
    const deleted = await invalidateOrgCache(env, 'org_acme', ['dashboard'], {
      socketFactory: fake.factory,
    });
    expect(deleted).toBe(1);
    expect(fake.store.has('pf:v1:org_acme:finance:shared:dashboard')).toBe(false);
    expect(fake.store.has('pf:v1:org_nimbus:finance:shared:dashboard')).toBe(true);

    // Every opened socket was cleanly closed
    expect(fake.closedCount.value).toBeGreaterThanOrEqual(4);
    // Plaintext only used for local dev container
    expect(fake.tlsUsed.every((u) => u === false)).toBe(true);
  });

  it('falls back cleanly to D1 when Redis connection fails or times out', async () => {
    const env = makeEnv({
      ENVIRONMENT: 'development',
      REDIS_HOST: 'redis',
      REDIS_TLS: 'false',
    });
    const brokenFactory: RedisSocketFactory = async () => {
      throw new Error('ECONNREFUSED');
    };
    const loader = vi.fn(async () => ({ ok: true, source: 'd1' }));

    const res = await withCache(
      env,
      { orgId: 'org_acme', role: 'admin', resource: 'forecasting' },
      90,
      loader,
      { socketFactory: brokenFactory },
    );
    expect(res.cached).toBe(false);
    expect(res.value).toEqual({ ok: true, source: 'd1' });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('reports local-only cache status accurately in production without Redis TLS', () => {
    const health = getPublicCacheHealth(makeEnv({ ENVIRONMENT: 'production' }));
    expect(health).toEqual({
      cacheBackend: 'none',
      cacheMode: 'unconfigured',
      cacheActiveLocallyOnly: true,
    });
  });
});
