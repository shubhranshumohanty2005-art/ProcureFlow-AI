import { Hono } from 'hono';
import { eq, and, desc, isNull, ne } from 'drizzle-orm';
import {
  acceptInviteSchema,
  createOrgSchema,
  requestOtpSchema,
  verifyOtpSchema,
} from '@shared/schemas.ts';
import { OTP_POLICY, DEFAULT_EMISSION_FACTORS_KG_PER_INR, type Role } from '@shared/constants.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { isDesignatedAdminEmail, resolveEffectiveRole } from '../../lib/admin-guard.ts';
import {
  constantTimeEqual,
  generateSixDigitCode,
  hashOtp,
  sha256Hex,
} from '../../lib/crypto.ts';
import { checkRateLimit } from '../../middleware/rateLimit.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { buildOtpEmailHtml, sendEmail } from '../../services/email.ts';
import { signFirebaseCustomToken } from '../../services/firebase-auth.ts';
import { logAudit } from '../../services/audit.ts';

export const authRoutes = new Hono<AppEnv>();

// Return authenticated user & active org memberships
authRoutes.get('/me', requireAuth, async (c) => {
  const user = c.get('user')!;
  const db = getDb(c.env.DB);
  const rawMemberships = await db
    .select({
      id: schema.organizations.id,
      name: schema.organizations.name,
      slug: schema.organizations.slug,
      currency: schema.organizations.currency,
      role: schema.orgMemberships.role,
      departmentId: schema.orgMemberships.departmentId,
      vendorId: schema.orgMemberships.vendorId,
    })
    .from(schema.orgMemberships)
    .innerJoin(schema.organizations, eq(schema.orgMemberships.orgId, schema.organizations.id))
    .where(and(eq(schema.orgMemberships.userId, user.id), eq(schema.orgMemberships.status, 'active')))
    .all();

  const memberships = rawMemberships.map((m) => ({
    ...m,
    role: resolveEffectiveRole(c.env, m.role as Role, user.email, user.emailVerified),
  }));

  const tenant = c.get('tenant');
  const activeOrg = tenant
    ? memberships.find((m) => m.id === tenant.orgId) ?? memberships[0] ?? null
    : memberships[0] ?? null;

  const isOwner = isDesignatedAdminEmail(c.env, user.email, user.emailVerified);
  return ok(c, {
    ...user,
    canCreateOrg: isOwner,
    canManageAdmins: isOwner,
    memberships,
    activeOrg,
  });
});

// Request 6-digit Email OTP (rate-limited by email & IP, 60s resend cooldown)
authRoutes.post('/otp/request', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = requestOtpSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Please enter a valid email address', 400, parsed.error.flatten());
  }

  const email = parsed.data.email.toLowerCase();
  const ip = c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For') ?? 'local';

  // Rate limit per email & IP
  const emailRl = await checkRateLimit(
    c.env.DB,
    `otp:email:${email}`,
    OTP_POLICY.RATE_LIMIT_PER_EMAIL_PER_HOUR,
    3600,
  );
  if (!emailRl.allowed) {
    return fail(c, 'RATE_LIMITED', 'Too many OTP requests for this email. Try again later.', 429, {
      retryAfterSeconds: emailRl.retryAfterSeconds,
    });
  }

  const ipRl = await checkRateLimit(
    c.env.DB,
    `otp:ip:${ip}`,
    OTP_POLICY.RATE_LIMIT_PER_IP_PER_HOUR,
    3600,
  );
  if (!ipRl.allowed) {
    return fail(c, 'RATE_LIMITED', 'Too many requests from this IP. Try again later.', 429, {
      retryAfterSeconds: ipRl.retryAfterSeconds,
    });
  }

  const db = getDb(c.env.DB);
  const latest = await db
    .select()
    .from(schema.emailOtpCodes)
    .where(eq(schema.emailOtpCodes.email, email))
    .orderBy(desc(schema.emailOtpCodes.createdAt))
    .get();

  if (latest) {
    const elapsedSec = (Date.now() - new Date(latest.createdAt).getTime()) / 1000;
    if (elapsedSec < OTP_POLICY.RESEND_COOLDOWN_SECONDS) {
      const wait = Math.ceil(OTP_POLICY.RESEND_COOLDOWN_SECONDS - elapsedSec);
      return fail(c, 'COOLDOWN', `Please wait ${wait}s before requesting a new code`, 429, {
        retryAfterSeconds: wait,
      });
    }
  }

  const code = generateSixDigitCode();
  const codeHash = await hashOtp(email, code, c.env.OTP_PEPPER ?? '');
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + OTP_POLICY.EXPIRY_SECONDS * 1000).toISOString();

  const otpId = generateId('otp');
  await db.insert(schema.emailOtpCodes).values({
    id: otpId,
    email,
    codeHash,
    attempts: 0,
    maxAttempts: OTP_POLICY.MAX_ATTEMPTS,
    expiresAt,
    ipAddress: ip,
    createdAt,
  });

  const emailResult = await sendEmail(c.env, {
    to: email,
    subject: `Your ProcureFlow AI verification code: ${code}`,
    html: buildOtpEmailHtml(code, OTP_POLICY.EXPIRY_SECONDS / 60),
    text: `Your ProcureFlow AI code is ${code}. It expires in 5 minutes.`,
  });

  if (emailResult.provider === 'unconfigured') {
    await db.delete(schema.emailOtpCodes).where(eq(schema.emailOtpCodes.id, otpId));
    return fail(
      c,
      'EMAIL_NOT_CONFIGURED',
      'Email not configured. Ask your administrator to set SMTP_USER and SMTP_PASS or sign in with Google.',
      503,
    );
  }

  if (emailResult.provider === 'rate_limited') {
    await db.delete(schema.emailOtpCodes).where(eq(schema.emailOtpCodes.id, otpId));
    return fail(
      c,
      'EMAIL_DAILY_LIMIT',
      emailResult.error ?? 'Daily email limit reached. Please try again tomorrow.',
      429,
    );
  }

  if (!emailResult.sent) {
    await db.delete(schema.emailOtpCodes).where(eq(schema.emailOtpCodes.id, otpId));
    return fail(
      c,
      'EMAIL_SEND_FAILED',
      emailResult.error ?? 'Unable to send verification email right now.',
      502,
    );
  }

  // Invalidate any older unconsumed codes for this email once the new email succeeds
  await db
    .update(schema.emailOtpCodes)
    .set({ consumedAt: nowIso() })
    .where(
      and(
        eq(schema.emailOtpCodes.email, email),
        isNull(schema.emailOtpCodes.consumedAt),
        ne(schema.emailOtpCodes.id, otpId),
      ),
    );

  return ok(c, {
    sent: true,
    expiresAt,
    expiresInSeconds: OTP_POLICY.EXPIRY_SECONDS,
    resendCooldownSeconds: OTP_POLICY.RESEND_COOLDOWN_SECONDS,
  });
});

// Verify Email OTP -> link or create user -> mint Firebase custom token
authRoutes.post('/otp/verify', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = verifyOtpSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid code format', 400, parsed.error.flatten());
  }

  const email = parsed.data.email.toLowerCase();
  const code = parsed.data.code;
  const db = getDb(c.env.DB);

  // Inspect the LATEST code for this email (including consumed ones)
  // so a double-submit or retry NEVER falls back to an older expired row.
  const otpRow = await db
    .select()
    .from(schema.emailOtpCodes)
    .where(eq(schema.emailOtpCodes.email, email))
    .orderBy(desc(schema.emailOtpCodes.createdAt))
    .get();

  if (!otpRow) {
    return fail(c, 'OTP_NOT_FOUND', 'No active verification code found. Request a new one.', 400);
  }

  if (otpRow.consumedAt) {
    return fail(
      c,
      'OTP_ALREADY_USED',
      'This verification code has already been used or replaced. Please request a new code.',
      409,
    );
  }

  if (new Date(otpRow.expiresAt).getTime() < Date.now()) {
    return fail(c, 'OTP_EXPIRED', 'Verification code has expired. Request a new one.', 400);
  }

  if (otpRow.attempts >= otpRow.maxAttempts) {
    return fail(c, 'OTP_LOCKED', 'Maximum verification attempts exceeded. Request a new code.', 429);
  }

  const expectedHash = await hashOtp(email, code, c.env.OTP_PEPPER ?? '');
  if (!constantTimeEqual(expectedHash, otpRow.codeHash)) {
    await db
      .update(schema.emailOtpCodes)
      .set({ attempts: otpRow.attempts + 1 })
      .where(eq(schema.emailOtpCodes.id, otpRow.id));
    const left = Math.max(otpRow.maxAttempts - (otpRow.attempts + 1), 0);
    return fail(c, 'OTP_INVALID', `Incorrect code. ${left} attempt(s) remaining.`, 400);
  }

  // Look up existing user and sign Firebase custom token BEFORE consuming the OTP
  // so a token-signing error never burns a valid user code.
  const existingUser = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
  const pendingUserId = existingUser?.id ?? generateId('usr');
  const uid = existingUser?.firebaseUid ?? pendingUserId;

  let customToken: string | null = null;
  try {
    customToken = await signFirebaseCustomToken(c.env, uid, {
      email,
      email_verified: true,
    });
  } catch (err) {
    const safeMsg = (err instanceof Error ? err.message : String(err)).slice(0, 120);
    console.error(`[Auth:otp_verify] Failed to sign Firebase custom token: ${safeMsg}`);
    return fail(
      c,
      'AUTH_SIGNING_FAILED',
      'Could not complete sign-in right now (token signing error). Please try again or sign in with Google.',
      503,
    );
  }

  // Single-use atomic consumption
  const claimedOtp = await db
    .update(schema.emailOtpCodes)
    .set({ consumedAt: nowIso() })
    .where(and(eq(schema.emailOtpCodes.id, otpRow.id), isNull(schema.emailOtpCodes.consumedAt)))
    .returning({ id: schema.emailOtpCodes.id })
    .get();

  if (!claimedOtp) {
    return fail(c, 'OTP_ALREADY_USED', 'Verification code has already been used.', 409);
  }

  // Create or verify user record
  let userRow = existingUser;
  if (!userRow) {
    const ts = nowIso();
    await db.insert(schema.users).values({
      id: pendingUserId,
      email,
      emailVerified: true,
      name: parsed.data.name ?? email.split('@')[0] ?? 'User',
      createdAt: ts,
      updatedAt: ts,
    });
    userRow = await db.select().from(schema.users).where(eq(schema.users.id, pendingUserId)).get();
  } else if (!userRow.emailVerified) {
    await db
      .update(schema.users)
      .set({ emailVerified: true, updatedAt: nowIso() })
      .where(eq(schema.users.id, userRow.id));
  }

  return ok(c, {
    user: {
      id: userRow!.id,
      email: userRow!.email,
      name: userRow!.name,
      emailVerified: true,
    },
    customToken,
  });
});

// Onboarding: create a new organization and become admin (designated ADMIN_EMAIL only)
authRoutes.post('/onboarding/org', requireAuth, async (c) => {
  const user = c.get('user')!;
  if (!isDesignatedAdminEmail(c.env, user.email, user.emailVerified)) {
    return fail(
      c,
      'ADMIN_ONLY',
      'Ask your admin for an invite. Only the designated administrator can create organizations.',
      403,
    );
  }
  const body = await c.req.json().catch(() => null);
  const parsed = createOrgSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid organization details', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const existing = await db
    .select()
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, parsed.data.slug))
    .get();
  if (existing) {
    return fail(c, 'SLUG_TAKEN', 'This organization URL slug is already in use', 409);
  }

  const orgId = generateId('org');
  const deptId = generateId('dept');
  const ts = nowIso();

  await db.insert(schema.organizations).values({
    id: orgId,
    name: parsed.data.name,
    slug: parsed.data.slug,
    currency: 'INR',
    createdAt: ts,
    updatedAt: ts,
  });

  await db.insert(schema.departments).values({
    id: deptId,
    orgId,
    name: 'General & Operations',
    code: 'OPS',
    headUserId: user.id,
    createdAt: ts,
  });

  await db.insert(schema.orgMemberships).values({
    id: generateId('mem'),
    orgId,
    userId: user.id,
    role: 'admin',
    departmentId: deptId,
    status: 'active',
    createdAt: ts,
  });

  // Seed default rough emission factors
  for (const [category, meta] of Object.entries(DEFAULT_EMISSION_FACTORS_KG_PER_INR)) {
    await db.insert(schema.emissionFactors).values({
      id: generateId('ef'),
      orgId,
      category,
      factorKgCo2PerInr: meta.factor,
      sourceNote: meta.source,
      isCustom: false,
      updatedBy: user.id,
      updatedAt: ts,
    });
  }

  await logAudit(c.env.DB, {
    orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: 'admin',
    entityType: 'organization',
    entityId: orgId,
    action: AUDIT_ACTIONS.ORG_CREATED,
    summary: `Created organization "${parsed.data.name}"`,
  });

  return ok(c, { id: orgId, name: parsed.data.name, slug: parsed.data.slug, role: 'admin' }, 201);
});

// Onboarding: accept an invite token
authRoutes.post('/onboarding/invite/accept', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = acceptInviteSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid invite token', 400);
  }

  const db = getDb(c.env.DB);
  const tokenHash = await sha256Hex(parsed.data.token);
  const invite = await db
    .select()
    .from(schema.invites)
    .where(and(eq(schema.invites.tokenHash, tokenHash), isNull(schema.invites.acceptedAt)))
    .get();

  if (!invite) {
    return fail(c, 'INVITE_NOT_FOUND', 'Invite is invalid or already used', 404);
  }
  if (new Date(invite.expiresAt).getTime() < Date.now()) {
    return fail(c, 'INVITE_EXPIRED', 'Invite has expired', 410);
  }
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    return fail(
      c,
      'INVITE_EMAIL_MISMATCH',
      'This invite was issued to a different email address',
      403,
    );
  }
  if (invite.role === 'admin') {
    const acceptorIsOwner = isDesignatedAdminEmail(c.env, user.email, user.emailVerified);
    let inviterIsOwner = false;
    if (!acceptorIsOwner && invite.invitedBy) {
      const inviter = await db
        .select({ email: schema.users.email, emailVerified: schema.users.emailVerified })
        .from(schema.users)
        .where(eq(schema.users.id, invite.invitedBy))
        .get();
      inviterIsOwner = isDesignatedAdminEmail(
        c.env,
        inviter?.email,
        Boolean(inviter?.emailVerified),
      );
    }
    if (!acceptorIsOwner && !inviterIsOwner) {
      return fail(
        c,
        'ADMIN_EMAIL_RESTRICTED',
        'Only the designated administrator may issue or accept an admin role invite.',
        403,
      );
    }
  }

  const existingMembership = await db
    .select({ id: schema.orgMemberships.id })
    .from(schema.orgMemberships)
    .where(
      and(
        eq(schema.orgMemberships.orgId, invite.orgId),
        eq(schema.orgMemberships.userId, user.id),
      ),
    )
    .get();
  if (existingMembership) {
    return fail(c, 'ALREADY_MEMBER', 'You are already a member of this organization', 409);
  }

  const ts = nowIso();
  // Atomically claim invite to prevent concurrent replay
  const claimedInvite = await db
    .update(schema.invites)
    .set({ acceptedAt: ts })
    .where(and(eq(schema.invites.id, invite.id), isNull(schema.invites.acceptedAt)))
    .returning({ id: schema.invites.id })
    .get();

  if (!claimedInvite) {
    return fail(c, 'INVITE_ALREADY_USED', 'Invite has already been used', 409);
  }

  try {
    await db.insert(schema.orgMemberships).values({
      id: generateId('mem'),
      orgId: invite.orgId,
      userId: user.id,
      role: invite.role,
      departmentId: invite.departmentId,
      vendorId: invite.vendorId,
      status: 'active',
      createdAt: ts,
    });
  } catch (err) {
    // Release invite claim if membership insert fails unexpectedly
    await db.update(schema.invites).set({ acceptedAt: null }).where(eq(schema.invites.id, invite.id));
    throw err;
  }

  await logAudit(c.env.DB, {
    orgId: invite.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: invite.role,
    entityType: 'invite',
    entityId: invite.id,
    action: AUDIT_ACTIONS.INVITE_ACCEPTED,
    summary: `${user.email} accepted invite as ${invite.role}`,
  });

  return ok(c, { orgId: invite.orgId, role: invite.role });
});
