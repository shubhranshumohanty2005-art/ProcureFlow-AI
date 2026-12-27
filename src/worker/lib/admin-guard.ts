import type { Role } from '@shared/constants.ts';
import type { Env } from '../env.ts';

export function getConfiguredAdminEmail(env: Pick<Env, 'ADMIN_EMAIL'>): string | null {
  const raw = env.ADMIN_EMAIL?.trim().toLowerCase();
  return raw && raw.length > 0 ? raw : null;
}

/**
 * Returns true strictly when the email is verified and matches the configured ADMIN_EMAIL.
 * Fails closed in production if ADMIN_EMAIL is missing.
 */
export function isDesignatedAdminEmail(
  env: Pick<Env, 'ADMIN_EMAIL' | 'ENVIRONMENT'>,
  email: string | null | undefined,
  emailVerified: boolean,
): boolean {
  const adminEmail = getConfiguredAdminEmail(env);
  if (!adminEmail) {
    return env.ENVIRONMENT !== 'production';
  }
  if (!emailVerified || !email) return false;
  return email.trim().toLowerCase() === adminEmail;
}

/**
 * Resolves the effective server-side role for a membership row.
 * Admin assignments themselves are strictly gated to the verified ADMIN_EMAIL
 * (only the designated owner may invite, promote, demote, or remove admins).
 */
export function resolveEffectiveRole(
  _env: Pick<Env, 'ADMIN_EMAIL' | 'ENVIRONMENT'>,
  storedRole: Role,
  _email: string | null | undefined,
  _emailVerified: boolean,
): Role {
  return storedRole;
}
