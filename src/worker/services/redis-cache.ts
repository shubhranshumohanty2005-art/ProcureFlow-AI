import { ROLES, type Role } from '@shared/constants.ts';
import type { Env } from '../env.ts';

export const DEFAULT_REDIS_PORT = 6379;
export const DEFAULT_CACHE_TTL_SECONDS = 60;
export const MIN_CACHE_TTL_SECONDS = 10;
export const MAX_CACHE_TTL_SECONDS = 300;
const REDIS_TIMEOUT_MS = 2_000;
const MAX_CACHED_VALUE_BYTES = 256 * 1024; // 256 KB guard for 30 MB free-tier memory

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'redis', 'host.docker.internal']);
const FORBIDDEN_RESOURCE_RE = /(?:^|[:/_-])(otp|token|tokens|auth|password|secret|permission|permissions|rbac|session|invite|email[-_]approval)(?:$|[:/_-])/i;
const CONTROL_CHAR_RE = /[\r\n\0]/;

export interface RedisSocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close(): Promise<void>;
}

export type RedisSocketFactory = (
  host: string,
  port: number,
  useTls: boolean,
) => RedisSocketLike | Promise<RedisSocketLike>;

export interface RedisConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  useTls: boolean;
}

export type RedisStatus =
  | { enabled: true; mode: 'tls' | 'local_plaintext'; hostScope: 'local' | 'remote' }
  | { enabled: false; reason: 'unconfigured' | 'tls_required_in_production' | 'plaintext_blocked_remote' };

export interface CacheKeyParams {
  orgId: string;
  role: Role | string;
  userId?: string;
  resource: string;
}

/**
 * Evaluates Redis configuration and enforces TLS strictly in production.
 * Plaintext TCP is allowed ONLY in non-production environments targeting a local container host.
 */
export function resolveRedisStatus(env: Env): { status: RedisStatus; config: RedisConfig | null } {
  const host = env.REDIS_HOST?.trim();
  if (!host || CONTROL_CHAR_RE.test(host) || host.includes('your-redis-host')) {
    return { status: { enabled: false, reason: 'unconfigured' }, config: null };
  }

  const port = Number.parseInt(env.REDIS_PORT ?? '', 10) || DEFAULT_REDIS_PORT;
  const isProd = env.ENVIRONMENT === 'production';
  const isLocalHost = LOCAL_DEV_HOSTS.has(host.toLowerCase());
  const requestedPlaintext = env.REDIS_TLS?.trim().toLowerCase() === 'false';

  if (requestedPlaintext) {
    if (isProd) {
      return { status: { enabled: false, reason: 'tls_required_in_production' }, config: null };
    }
    if (!isLocalHost) {
      return { status: { enabled: false, reason: 'plaintext_blocked_remote' }, config: null };
    }
  }

  const useTls = !requestedPlaintext;
  const username = env.REDIS_USERNAME?.trim() || undefined;
  const password = env.REDIS_PASSWORD?.trim() || undefined;

  if ((username && CONTROL_CHAR_RE.test(username)) || (password && CONTROL_CHAR_RE.test(password))) {
    return { status: { enabled: false, reason: 'unconfigured' }, config: null };
  }

  // Require credentials when connecting to a remote Redis server
  if (!isLocalHost && !password) {
    return { status: { enabled: false, reason: 'unconfigured' }, config: null };
  }

  return {
    status: {
      enabled: true,
      mode: useTls ? 'tls' : 'local_plaintext',
      hostScope: isLocalHost ? 'local' : 'remote',
    },
    config: { host, port, username, password, useTls },
  };
}

/**
 * Builds a tenant-, role-, and optionally user-scoped cache key.
 * Strictly blocks caching OTPs, tokens, auth, passwords, or permission checks.
 */
export function buildCacheKey(params: CacheKeyParams): string {
  const orgId = params.orgId.trim();
  const role = String(params.role).trim().toLowerCase();
  const resource = params.resource.trim().toLowerCase();
  const userPart = params.userId?.trim() || 'shared';

  if (!orgId || !role || !resource) {
    throw new Error('Cache key requires orgId, role, and resource');
  }
  if (CONTROL_CHAR_RE.test(`${orgId}${role}${userPart}${resource}`)) {
    throw new Error('Invalid control characters in cache key');
  }
  if (FORBIDDEN_RESOURCE_RE.test(resource)) {
    throw new Error(`Refusing to cache sensitive resource "${resource}"`);
  }

  return `pf:v1:${orgId}:${role}:${userPart}:${resource}`;
}

export function encodeRespCommand(args: string[]): string {
  let out = `*${args.length}\r\n`;
  const encoder = new TextEncoder();
  for (const arg of args) {
    const byteLen = encoder.encode(arg).byteLength;
    out += `$${byteLen}\r\n${arg}\r\n`;
  }
  return out;
}

function redactPassword(text: string, password?: string): string {
  if (!password) return text;
  return text.split(password).join('[REDACTED]');
}

class RespReader {
  private buf = new Uint8Array(0);
  private decoder = new TextDecoder();

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  private append(chunk: Uint8Array) {
    const next = new Uint8Array(this.buf.length + chunk.length);
    next.set(this.buf, 0);
    next.set(chunk, this.buf.length);
    this.buf = next;
  }

  private async ensureBytes(minBytes: number, deadline: number): Promise<void> {
    while (this.buf.length < minBytes) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Redis read timed out');
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Redis read timed out')), remaining),
      );
      const { value, done } = await Promise.race([this.reader.read(), timeout]);
      if (done) throw new Error('Redis closed connection unexpectedly');
      if (value) this.append(value);
    }
  }

  private async readLine(deadline: number): Promise<string> {
    while (true) {
      for (let i = 0; i < this.buf.length - 1; i++) {
        if (this.buf[i] === 13 && this.buf[i + 1] === 10) {
          const line = this.decoder.decode(this.buf.slice(0, i));
          this.buf = this.buf.slice(i + 2);
          return line;
        }
      }
      await this.ensureBytes(this.buf.length + 1, deadline);
    }
  }

  async readReply(timeoutMs = REDIS_TIMEOUT_MS): Promise<string | number | null> {
    const deadline = Date.now() + timeoutMs;
    const line = await this.readLine(deadline);
    const prefix = line[0];
    const body = line.slice(1);

    if (prefix === '+') return body;
    if (prefix === '-') throw new Error(`Redis error: ${body}`);
    if (prefix === ':') return Number.parseInt(body, 10);
    if (prefix === '$') {
      const len = Number.parseInt(body, 10);
      if (len < 0) return null;
      await this.ensureBytes(len + 2, deadline);
      const data = this.decoder.decode(this.buf.slice(0, len));
      this.buf = this.buf.slice(len + 2);
      return data;
    }
    throw new Error(`Unsupported RESP reply prefix: ${prefix ?? 'empty'}`);
  }
}

async function defaultRedisSocketFactory(
  host: string,
  port: number,
  useTls: boolean,
): Promise<RedisSocketLike> {
  const mod = await import('cloudflare:sockets');
  return mod.connect(
    { hostname: host, port },
    { secureTransport: useTls ? 'on' : 'off', allowHalfOpen: false },
  ) as RedisSocketLike;
}

async function withRedisSession<T>(
  config: RedisConfig,
  fn: (send: (args: string[]) => Promise<string | number | null>) => Promise<T>,
  socketFactory?: RedisSocketFactory,
): Promise<T> {
  const socket = socketFactory
    ? await socketFactory(config.host, config.port, config.useTls)
    : await defaultRedisSocketFactory(config.host, config.port, config.useTls);

  const encoder = new TextEncoder();
  const writer = socket.writable.getWriter();
  const reader = new RespReader(socket.readable.getReader());

  const send = async (args: string[]) => {
    await writer.write(encoder.encode(encodeRespCommand(args)));
    return reader.readReply(REDIS_TIMEOUT_MS);
  };

  try {
    if (config.password) {
      const authArgs = config.username
        ? ['AUTH', config.username, config.password]
        : ['AUTH', config.password];
      await send(authArgs);
    }

    const result = await fn(send);
    await writer.write(encoder.encode(encodeRespCommand(['QUIT']))).catch(() => undefined);
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Redis operation failed';
    throw new Error(redactPassword(msg, config.password));
  } finally {
    try {
      writer.releaseLock();
    } catch {
      // ignore
    }
    await socket.close().catch(() => undefined);
  }
}

function clampTtl(ttlSeconds: number): number {
  if (!Number.isFinite(ttlSeconds)) return DEFAULT_CACHE_TTL_SECONDS;
  return Math.min(Math.max(Math.round(ttlSeconds), MIN_CACHE_TTL_SECONDS), MAX_CACHE_TTL_SECONDS);
}

/**
 * Cache-aside helper backed by Redis TCP (TLS required in production).
 * On ANY Redis error, timeout, missing config, or blocked plaintext, reads cleanly from D1 via `loader()`.
 */
export async function withCache<T>(
  env: Env,
  keyParams: CacheKeyParams,
  ttlSeconds: number,
  loader: () => Promise<T>,
  opts?: { socketFactory?: RedisSocketFactory },
): Promise<{ value: T; cached: boolean }> {
  const key = buildCacheKey(keyParams);
  const { config } = resolveRedisStatus(env);

  if (!config) {
    return { value: await loader(), cached: false };
  }

  try {
    const hit = await withRedisSession(
      config,
      async (send) => send(['GET', key]),
      opts?.socketFactory,
    );
    if (typeof hit === 'string') {
      return { value: JSON.parse(hit) as T, cached: true };
    }
  } catch {
    // Graceful D1 fallback on Redis outage, timeout, or parse issue
    return { value: await loader(), cached: false };
  }

  const fresh = await loader();
  const serialized = JSON.stringify(fresh);
  if (new TextEncoder().encode(serialized).byteLength <= MAX_CACHED_VALUE_BYTES) {
    await withRedisSession(
      config,
      async (send) => send(['SET', key, serialized, 'EX', String(clampTtl(ttlSeconds))]),
      opts?.socketFactory,
    ).catch(() => undefined);
  }

  return { value: fresh, cached: false };
}

/**
 * Deletes exact org- & role-scoped cache keys on mutations (never runs KEYS * or FLUSHALL).
 */
export async function invalidateOrgCache(
  env: Env,
  orgId: string,
  resources: readonly string[],
  opts?: { userId?: string; socketFactory?: RedisSocketFactory },
): Promise<number> {
  const { config } = resolveRedisStatus(env);
  if (!config || resources.length === 0) return 0;

  const keys: string[] = [];
  for (const resource of resources) {
    for (const role of ROLES) {
      keys.push(buildCacheKey({ orgId, role, userId: opts?.userId, resource }));
    }
  }

  try {
    const deleted = await withRedisSession(
      config,
      async (send) => send(['DEL', ...keys]),
      opts?.socketFactory,
    );
    return typeof deleted === 'number' ? deleted : 0;
  } catch {
    return 0;
  }
}

export function getPublicCacheHealth(env: Env) {
  const { status } = resolveRedisStatus(env);
  return {
    cacheBackend: status.enabled ? 'redis' : 'none',
    cacheMode: status.enabled ? status.mode : status.reason,
    cacheActiveLocallyOnly: env.ENVIRONMENT === 'production' && (!status.enabled || status.hostScope === 'local'),
  };
}
