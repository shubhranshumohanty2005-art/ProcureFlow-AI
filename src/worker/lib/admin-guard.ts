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
 * Used when checking invite target emails before a user signs in.
 * Fails closed in production if ADMIN_EMAIL is missing.
 */
export function canEmailReceiveAdminRole(
  env: Pick<Env, 'ADMIN_EMAIL' | 'ENVIRONMENT'>,
  email: string | null | undefined,
): boolean {
  const adminEmail = getConfiguredAdminEmail(env);
  if (!adminEmail) {
    return env.ENVIRONMENT !== 'production';
  }
  if (!email) return false;
  return email.trim().toLowerCase() === adminEmail;
}

/**
 * Defense-in-depth: even if a legacy or tampered DB membership row says `admin`,
 * only the verified ADMIN_EMAIL may act with the `admin` role on the server.
 */
export function resolveEffectiveRole(
  env: Pick<Env, 'ADMIN_EMAIL' | 'ENVIRONMENT'>,
  storedRole: Role,
  email: string | null | undefined,
  emailVerified: boolean,
): Role {
  if (storedRole === 'admin' && !isDesignatedAdminEmail(env, email, emailVerified)) {
    return 'employee';
  }
  return storedRole;
}
