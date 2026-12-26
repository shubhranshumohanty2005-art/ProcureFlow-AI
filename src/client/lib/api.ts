import type { ApiResponse } from '@shared/types.ts';

const TOKEN_KEY = 'pf_auth_token';
const DEMO_USER_KEY = 'pf_demo_user';
const ORG_ID_KEY = 'pf_active_org_id';

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getDemoUserEmail(): string | null {
  return localStorage.getItem(DEMO_USER_KEY);
}

export function setDemoUserEmail(email: string | null): void {
  if (email) localStorage.setItem(DEMO_USER_KEY, email);
  else localStorage.removeItem(DEMO_USER_KEY);
}

export function getActiveOrgId(): string | null {
  return localStorage.getItem(ORG_ID_KEY);
}

export function setActiveOrgId(orgId: string | null): void {
  if (orgId) localStorage.setItem(ORG_ID_KEY, orgId);
  else localStorage.removeItem(ORG_ID_KEY);
}

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  const token = getAuthToken();
  const demoUser = getDemoUserEmail();
  const orgId = getActiveOrgId();

  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (demoUser && !token) headers.set('X-Demo-User', demoUser);
  if (orgId) headers.set('X-Org-Id', orgId);
  if (options.json !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path.startsWith('http') ? path : `/api${path}`, {
    ...options,
    headers,
    ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}),
  });

  const payload = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!res.ok || !payload || !payload.ok) {
    const err = payload && !payload.ok ? payload.error : null;
    throw new ApiClientError(
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed (${res.status})`,
      res.status,
      err?.details,
    );
  }
  return payload.data;
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path, { method: 'GET' }),
  post: <T>(path: string, json?: unknown) => apiFetch<T>(path, { method: 'POST', json }),
  put: <T>(path: string, json?: unknown) => apiFetch<T>(path, { method: 'PUT', json }),
  patch: <T>(path: string, json?: unknown) => apiFetch<T>(path, { method: 'PATCH', json }),
  delete: <T>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
};
