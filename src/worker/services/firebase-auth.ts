import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import type { Env } from '../env.ts';

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

export interface VerifiedFirebaseToken {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
): Promise<VerifiedFirebaseToken> {
  const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
  });

  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Firebase ID token missing subject');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === 'string' ? payload.name : null,
    picture: typeof payload.picture === 'string' ? payload.picture : null,
  };
}

export function normalizePrivateKeyPem(rawKey: string): string {
  let pem = rawKey.trim();
  if (
    (pem.startsWith('"') && pem.endsWith('"')) ||
    (pem.startsWith("'") && pem.endsWith("'"))
  ) {
    pem = pem.slice(1, -1).trim();
  }
  return pem.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n');
}

/**
 * Signs a Firebase Custom Token on Cloudflare Workers using Web Crypto via `jose`.
 * The client passes the returned string directly to `signInWithCustomToken(auth, token)`.
 */
export async function signFirebaseCustomToken(
  env: Env,
  uid: string,
  claims?: Record<string, unknown>,
): Promise<string | null> {
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim().replace(/^["']|["']$/g, '');
  const rawKey = env.FIREBASE_PRIVATE_KEY;

  if (!clientEmail || !rawKey || rawKey.includes('REPLACE_WITH_KEY')) {
    return null;
  }

  const normalizedPem = normalizePrivateKeyPem(rawKey);
  const privateKey = await importPKCS8(normalizedPem, 'RS256');
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({
    uid,
    ...(claims ? { claims } : {}),
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(privateKey);
}
