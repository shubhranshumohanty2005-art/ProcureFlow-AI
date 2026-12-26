import { createMiddleware } from 'hono/factory';
import { eq, and } from 'drizzle-orm';
import type { Role } from '@shared/constants.ts';
import type { AppEnv } from '../env.ts';
import { getDb, schema } from '../db/client.ts';
import { verifyFirebaseIdToken } from '../services/firebase-auth.ts';
import { fail, generateId, nowIso } from '../lib/http.ts';

/**
 * Authenticates requests via:
 * 1) Authorization: Bearer <Firebase ID Token> (verified via `jose` against Google JWKS)
 * 2) When DEMO_MODE === 'true', optional `X-Demo-User` header for frictionless local/demo preview
 */
export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const authHeader = c.req.header('Authorization');
  const demoUserHeader = c.req.header('X-Demo-User');
  const db = getDb(c.env.DB);

  c.set('user', null);
  c.set('tenant', null);
  c.set('isDemoAuth', false);

  const allowDemoAuth = c.env.DEMO_MODE === 'true' && c.env.ENVIRONMENT !== 'production';

  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const projectId = c.env.FIREBASE_PROJECT_ID;

    if (projectId && !token.startsWith('demo:')) {
      try {
        const verified = await verifyFirebaseIdToken(token, projectId);
        // Link accounts by verified email
        let userRow = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.firebaseUid, verified.uid))
          .get();

        if (!userRow && verified.email) {
          userRow = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.email, verified.email))
            .get();

          if (userRow && verified.emailVerified) {
            await db
              .update(schema.users)
              .set({
                firebaseUid: verified.uid,
                emailVerified: true,
                avatarUrl: userRow.avatarUrl ?? verified.picture,
                updatedAt: nowIso(),
              })
              .where(eq(schema.users.id, userRow.id));
            userRow = { ...userRow, firebaseUid: verified.uid, emailVerified: true };
          }
        }

        if (!userRow && verified.email) {
          const id = generateId('usr');
          const ts = nowIso();
          await db.insert(schema.users).values({
            id,
            firebaseUid: verified.uid,
            email: verified.email,
            emailVerified: verified.emailVerified,
            name: verified.name ?? verified.email.split('@')[0] ?? 'User',
            avatarUrl: verified.picture,
            createdAt: ts,
            updatedAt: ts,
          });
          userRow = await db.select().from(schema.users).where(eq(schema.users.id, id)).get();
        }

        if (userRow) {
          c.set('user', {
            id: userRow.id,
            firebaseUid: userRow.firebaseUid,
            email: userRow.email,
            name: userRow.name,
            avatarUrl: userRow.avatarUrl,
            emailVerified: userRow.emailVerified,
            telegramChatId: userRow.telegramChatId,
          });
        }
      } catch {
        return fail(c, 'INVALID_TOKEN', 'Invalid or expired authentication token', 401);
      }
    } else if (allowDemoAuth && token.startsWith('demo:')) {
      const demoEmail = token.slice(5).toLowerCase().trim();
      const userRow = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, demoEmail))
        .get();
      if (userRow) {
        c.set('user', {
          id: userRow.id,
          firebaseUid: userRow.firebaseUid,
          email: userRow.email,
          name: userRow.name,
          avatarUrl: userRow.avatarUrl,
          emailVerified: true,
          telegramChatId: userRow.telegramChatId,
        });
        c.set('isDemoAuth', true);
      }
    }
  } else if (allowDemoAuth && demoUserHeader) {
    const userRow = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, demoUserHeader.toLowerCase().trim()))
      .get();
    if (userRow) {
      c.set('user', {
        id: userRow.id,
        firebaseUid: userRow.firebaseUid,
        email: userRow.email,
        name: userRow.name,
        avatarUrl: userRow.avatarUrl,
        emailVerified: true,
        telegramChatId: userRow.telegramChatId,
      });
      c.set('isDemoAuth', true);
    }
  }

  // Resolve tenant if user is authenticated
  const user = c.get('user');
  if (user) {
    const requestedOrgId = c.req.header('X-Org-Id');
    const memberships = await db
      .select({
        orgId: schema.orgMemberships.orgId,
        role: schema.orgMemberships.role,
        departmentId: schema.orgMemberships.departmentId,
        vendorId: schema.orgMemberships.vendorId,
        orgName: schema.organizations.name,
        orgSlug: schema.organizations.slug,
      })
      .from(schema.orgMemberships)
      .innerJoin(schema.organizations, eq(schema.orgMemberships.orgId, schema.organizations.id))
      .where(
        and(eq(schema.orgMemberships.userId, user.id), eq(schema.orgMemberships.status, 'active')),
      )
      .all();

    const active = requestedOrgId
      ? memberships.find((m) => m.orgId === requestedOrgId)
      : memberships[0];

    if (active) {
      c.set('tenant', {
        orgId: active.orgId,
        orgName: active.orgName,
        orgSlug: active.orgSlug,
        role: active.role as Role,
        departmentId: active.departmentId,
        vendorId: active.vendorId,
      });
    }
  }

  await next();
});

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('user')) {
    return fail(c, 'UNAUTHORIZED', 'Authentication required', 401);
  }
  await next();
});
