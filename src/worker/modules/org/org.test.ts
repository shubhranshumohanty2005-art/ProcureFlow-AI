import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Role } from '@shared/constants.ts';
import type { AppEnv, Env } from '../../env.ts';
import { orgRoutes } from './routes.ts';

function createTestD1(): { d1: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(readFileSync(resolve(process.cwd(), 'migrations/0000_init.sql'), 'utf8'));
  sqlite.exec(readFileSync(resolve(process.cwd(), 'migrations/0001_add_file_objects.sql'), 'utf8'));

  const normalize = (v: unknown): string | number | bigint | Uint8Array | null => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') return v;
    if (v instanceof Uint8Array) return v;
    return String(v);
  };

  function makeStatement(query: string, params: unknown[] = []) {
    return {
      bind: (...args: unknown[]) => makeStatement(query, args),
      all: async () => ({ results: sqlite.prepare(query).all(...params.map(normalize)), success: true, meta: { changes: 0 } }),
      first: async (col?: string) => {
        const row = sqlite.prepare(query).get(...params.map(normalize)) as Record<string, unknown> | undefined;
        if (!row) return null;
        return col ? row[col] : row;
      },
      raw: async () => {
        const stmt = sqlite.prepare(query);
        stmt.setReturnArrays(true);
        const rows = stmt.all(...params.map(normalize));
        stmt.setReturnArrays(false);
        return rows;
      },
      run: async () => {
        const stmt = sqlite.prepare(query);
        if (/^\s*select\b/i.test(query) || /\breturning\b/i.test(query)) {
          const rows = stmt.all(...params.map(normalize));
          return { results: rows, success: true, meta: { changes: rows.length } };
        }
        const info = stmt.run(...params.map(normalize));
        return { results: [], success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  const d1 = {
    prepare: (query: string) => makeStatement(query),
    batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    exec: async (query: string) => {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;

  return { d1, sqlite };
}

function makeEnv(d1: D1Database): Env {
  return {
    DB: d1,
    AI: {} as Ai,
    ENVIRONMENT: 'production',
    APP_URL: 'https://procureflow.test',
    STORAGE_BACKEND: 'memory',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
  };
}

interface AuthContext {
  userId: string;
  email: string;
  name: string;
  orgId: string;
  orgName: string;
  role: Role;
  vendorId?: string | null;
}

function makeApp(users: Record<string, AuthContext>) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const auth = users[c.req.header('x-user') ?? ''];
    if (auth) {
      c.set('user', {
        id: auth.userId,
        email: auth.email,
        name: auth.name,
        emailVerified: true,
        avatarUrl: null,
        firebaseUid: null,
        telegramChatId: null,
      });
      c.set('tenant', { orgId: auth.orgId, orgName: auth.orgName, orgSlug: auth.orgId, role: auth.role, departmentId: null, vendorId: auth.vendorId ?? null });
    }
    await next();
  });
  app.route('/org', orgRoutes);
  return app;
}

function seedOrgs(sqlite: DatabaseSync) {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO organizations (id, name, slug, currency, settings_json, plan, created_at, updated_at)
       VALUES ('org_a', 'Alpha', 'alpha', 'INR', '{}', 'free', ?, ?), ('org_b', 'Beta', 'beta', 'INR', '{}', 'free', ?, ?)`,
    )
    .run(now, now, now, now);

  sqlite
    .prepare(
      `INSERT INTO departments (id, org_id, name, code, created_at)
       VALUES ('dept_a', 'org_a', 'Engineering', 'ENG', ?), ('dept_b', 'org_b', 'Finance', 'FIN', ?)`,
    )
    .run(now, now);

  sqlite
    .prepare(
      `INSERT INTO vendors (id, org_id, code, name, contact_name, email, category, created_at, updated_at)
       VALUES ('v_a', 'org_a', 'VA', 'Vendor A', 'Contact A', 'va@test.com', 'IT', ?, ?),
              ('v_b', 'org_b', 'VB', 'Vendor B', 'Contact B', 'vb@test.com', 'IT', ?, ?)`,
    )
    .run(now, now, now, now);

  const users = [
    ['u_admin_a', 'admin@a.test', 'Admin A'],
    ['u_fin_a', 'fin@a.test', 'Finance A'],
    ['u_mgr_a', 'mgr@a.test', 'Manager A'],
    ['u_emp_a', 'emp@a.test', 'Employee A'],
    ['u_wh_a', 'wh@a.test', 'Warehouse A'],
    ['u_ven_a', 'ven@a.test', 'Vendor User A'],
    ['u_admin_b', 'admin@b.test', 'Admin B'],
  ] as const;

  for (const [id, email, name] of users) {
    sqlite
      .prepare(`INSERT INTO users (id, email, email_verified, name, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)`)
      .run(id, email, name, now, now);
  }

  sqlite
    .prepare(
      `INSERT INTO org_memberships (id, org_id, user_id, role, department_id, vendor_id, status, created_at) VALUES
       ('m_admin_a', 'org_a', 'u_admin_a', 'admin', 'dept_a', NULL, 'active', ?),
       ('m_fin_a', 'org_a', 'u_fin_a', 'finance', 'dept_a', NULL, 'active', ?),
       ('m_mgr_a', 'org_a', 'u_mgr_a', 'manager', 'dept_a', NULL, 'active', ?),
       ('m_emp_a', 'org_a', 'u_emp_a', 'employee', 'dept_a', NULL, 'active', ?),
       ('m_wh_a', 'org_a', 'u_wh_a', 'warehouse', 'dept_a', NULL, 'active', ?),
       ('m_ven_a', 'org_a', 'u_ven_a', 'vendor', NULL, 'v_a', 'active', ?),
       ('m_admin_b', 'org_b', 'u_admin_b', 'admin', 'dept_b', NULL, 'active', ?)`,
    )
    .run(now, now, now, now, now, now, now);

  return {
    adminA: { userId: 'u_admin_a', email: 'admin@a.test', name: 'Admin A', orgId: 'org_a', orgName: 'Alpha', role: 'admin' as Role },
    finA: { userId: 'u_fin_a', email: 'fin@a.test', name: 'Finance A', orgId: 'org_a', orgName: 'Alpha', role: 'finance' as Role },
    mgrA: { userId: 'u_mgr_a', email: 'mgr@a.test', name: 'Manager A', orgId: 'org_a', orgName: 'Alpha', role: 'manager' as Role },
    empA: { userId: 'u_emp_a', email: 'emp@a.test', name: 'Employee A', orgId: 'org_a', orgName: 'Alpha', role: 'employee' as Role },
    whA: { userId: 'u_wh_a', email: 'wh@a.test', name: 'Warehouse A', orgId: 'org_a', orgName: 'Alpha', role: 'warehouse' as Role },
    venA: { userId: 'u_ven_a', email: 'ven@a.test', name: 'Vendor User A', orgId: 'org_a', orgName: 'Alpha', role: 'vendor' as Role, vendorId: 'v_a' },
    adminB: { userId: 'u_admin_b', email: 'admin@b.test', name: 'Admin B', orgId: 'org_b', orgName: 'Beta', role: 'admin' as Role },
  };
}

describe('org routes — departments CRUD, RBAC, members, invites & audit logs', () => {
  it('supports departments CRUD with duplicate code guard and blocks deletion while in use', async () => {
    const { d1, sqlite } = createTestD1();
    const users = seedOrgs(sqlite);
    const app = makeApp(users);
    const env = makeEnv(d1);

    // Vendors cannot view internal departments
    expect((await app.request('/org/departments', { headers: { 'x-user': 'venA' } }, env)).status).toBe(403);

    // Non-admin cannot create
    expect(
      (
        await app.request(
          '/org/departments',
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'mgrA' }, body: JSON.stringify({ name: 'Legal', code: 'LEG' }) },
          env,
        )
      ).status,
    ).toBe(403);

    // Admin creates, updates, blocks dup, and deletes unused dept
    const createRes = await app.request(
      '/org/departments',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ name: 'Legal', code: 'leg' }) },
      env,
    );
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { data: { id: string; code: string } }).data;
    expect(created.code).toBe('LEG');

    const dupRes = await app.request(
      '/org/departments',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ name: 'Legal 2', code: 'LEG' }) },
      env,
    );
    expect(dupRes.status).toBe(409);

    const patchRes = await app.request(
      `/org/departments/${created.id}`,
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ name: 'Legal & Compliance' }) },
      env,
    );
    expect(patchRes.status).toBe(200);

    // Cross-org update blocked
    expect(
      (
        await app.request(
          `/org/departments/${created.id}`,
          { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminB' }, body: JSON.stringify({ name: 'Hijack' }) },
          env,
        )
      ).status,
    ).toBe(404);

    // Deleting referenced dept_a blocked
    expect((await app.request('/org/departments/dept_a', { method: 'DELETE', headers: { 'x-user': 'adminA' } }, env)).status).toBe(409);

    // Deleting unused dept succeeds
    expect((await app.request(`/org/departments/${created.id}`, { method: 'DELETE', headers: { 'x-user': 'adminA' } }, env)).status).toBe(200);
  });

  it('protects last admin from demotion/removal, blocks vendor escalation, and blocks vendor from listing staff', async () => {
    const { d1, sqlite } = createTestD1();
    const users = seedOrgs(sqlite);
    const app = makeApp(users);
    const env = makeEnv(d1);
    const ownerEnv: Env = { ...env, ADMIN_EMAIL: 'admin@a.test' };

    // Vendor blocked from reading staff directory
    expect((await app.request('/org/members', { headers: { 'x-user': 'venA' } }, env)).status).toBe(403);

    // Owner cannot demote or remove last active admin (409)
    expect(
      (
        await app.request(
          '/org/members/m_admin_a',
          { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'manager' }) },
          ownerEnv,
        )
      ).status,
    ).toBe(409);
    expect((await app.request('/org/members/m_admin_a', { method: 'DELETE', headers: { 'x-user': 'adminA' } }, ownerEnv)).status).toBe(409);

    // Cannot escalate vendor membership to admin (403 fail-closed without ADMIN_EMAIL; 400 for owner) or other internal role (400)
    const escAdminRes = await app.request(
      '/org/members/m_ven_a',
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'admin' }) },
      env,
    );
    expect(escAdminRes.status).toBe(403);
    const escAdminOwnerRes = await app.request(
      '/org/members/m_ven_a',
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'admin' }) },
      ownerEnv,
    );
    expect(escAdminOwnerRes.status).toBe(400);
    const escRes = await app.request(
      '/org/members/m_ven_a',
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'manager' }) },
      env,
    );
    expect(escRes.status).toBe(400);

    // Cannot convert internal member to vendor
    const toVendorRes = await app.request(
      '/org/members/m_emp_a',
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'vendor' }) },
      env,
    );
    expect(toVendorRes.status).toBe(400);

    // Cross-org department assignment rejected
    const badDept = await app.request(
      '/org/members/m_emp_a',
      { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ departmentId: 'dept_b' }) },
      env,
    );
    expect(badDept.status).toBe(400);

    // Promoting a non-ADMIN_EMAIL employee to admin is forbidden in production (fail-closed)
    expect(
      (
        await app.request(
          '/org/members/m_emp_a',
          { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'admin' }) },
          env,
        )
      ).status,
    ).toBe(403);

    // Valid non-admin role update succeeds (employee -> manager)
    expect(
      (
        await app.request(
          '/org/members/m_emp_a',
          { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'manager' }) },
          env,
        )
      ).status,
    ).toBe(200);

    // Last active admin still cannot be demoted (by owner)
    expect(
      (
        await app.request(
          '/org/members/m_admin_a',
          { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ role: 'manager' }) },
          ownerEnv,
        )
      ).status,
    ).toBe(409);
  });

  it('creates, lists, and revokes invites with cross-org validation and honest emailSent/emailWarning', async () => {
    const { d1, sqlite } = createTestD1();
    const users = seedOrgs(sqlite);
    const app = makeApp(users);
    const env = makeEnv(d1);

    // Cross-org dept rejected
    expect(
      (
        await app.request(
          '/org/invites',
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ email: 'new@a.test', role: 'employee', departmentId: 'dept_b' }) },
          env,
        )
      ).status,
    ).toBe(400);

    // Vendor invite without vendorId rejected
    expect(
      (
        await app.request(
          '/org/invites',
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ email: 'v@ext.test', role: 'vendor' }) },
          env,
        )
      ).status,
    ).toBe(400);

    // Vendor invite with cross-org vendorId rejected
    expect(
      (
        await app.request(
          '/org/invites',
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ email: 'v@ext.test', role: 'vendor', vendorId: 'v_b' }) },
          env,
        )
      ).status,
    ).toBe(400);

    // Internal role invite with vendorId rejected
    expect(
      (
        await app.request(
          '/org/invites',
          { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ email: 'x@a.test', role: 'finance', vendorId: 'v_a' }) },
          env,
        )
      ).status,
    ).toBe(400);

    // Valid invite without SMTP configured returns honest emailSent=false and emailWarning
    const createRes = await app.request(
      '/org/invites',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'adminA' }, body: JSON.stringify({ email: 'hire@a.test', role: 'finance', departmentId: 'dept_a' }) },
      env,
    );
    expect(createRes.status).toBe(201);
    const inv = ((await createRes.json()) as {
      data: { id: string; inviteKey: string; acceptUrl: string; emailSent: boolean; emailWarning?: string };
    }).data;
    expect(inv.emailSent).toBe(false);
    expect(inv.emailWarning).toBeTruthy();
    expect(inv.inviteKey).toBeTruthy();
    expect(inv.acceptUrl).toContain(`invite=${inv.inviteKey}`);

    // Resend rotates the invite key and returns honest emailSent/emailWarning
    const resendRes = await app.request(
      `/org/invites/${inv.id}/resend`,
      { method: 'POST', headers: { 'x-user': 'adminA' } },
      env,
    );
    expect(resendRes.status).toBe(200);
    const resent = ((await resendRes.json()) as {
      data: { id: string; inviteKey: string; emailSent: boolean; emailWarning?: string };
    }).data;
    expect(resent.id).toBe(inv.id);
    expect(resent.inviteKey).toBeTruthy();
    expect(resent.inviteKey).not.toBe(inv.inviteKey);
    expect(resent.emailSent).toBe(false);
    expect(resent.emailWarning).toBeTruthy();

    // Cross-org resend blocked
    expect(
      (await app.request(`/org/invites/${inv.id}/resend`, { method: 'POST', headers: { 'x-user': 'adminB' } }, env)).status,
    ).toBe(404);

    // Admin A sees it, Admin B does not
    const listA = ((await (await app.request('/org/invites', { headers: { 'x-user': 'adminA' } }, env)).json()) as { data: Array<{ id: string; tokenHash?: string }> }).data;
    expect(listA).toHaveLength(1);
    expect(listA[0]?.tokenHash).toBeUndefined();
    const listB = ((await (await app.request('/org/invites', { headers: { 'x-user': 'adminB' } }, env)).json()) as { data: unknown[] }).data;
    expect(listB).toHaveLength(0);

    // Cross-org revoke blocked
    expect((await app.request(`/org/invites/${inv.id}`, { method: 'DELETE', headers: { 'x-user': 'adminB' } }, env)).status).toBe(404);

    // Admin A revokes invite
    expect((await app.request(`/org/invites/${inv.id}`, { method: 'DELETE', headers: { 'x-user': 'adminA' } }, env)).status).toBe(200);
    const afterA = ((await (await app.request('/org/invites', { headers: { 'x-user': 'adminA' } }, env)).json()) as { data: unknown[] }).data;
    expect(afterA).toHaveLength(0);
  });

  it('enforces audit-logs RBAC (admin/finance/manager allowed, employee/warehouse/vendor 403), org isolation, search & pagination', async () => {
    const { d1, sqlite } = createTestD1();
    const users = seedOrgs(sqlite);
    const app = makeApp(users);
    const env = makeEnv(d1);

    const base = Date.now();
    for (let i = 0; i < 4; i++) {
      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, org_id, actor_id, actor_name, actor_role, entity_type, entity_id, action, summary, created_at)
           VALUES (?, 'org_a', 'u_admin_a', 'Admin A', 'admin', 'purchase_request', ?, 'pr.created', ?, ?)`,
        )
        .run(`aud_a_${i}`, `pr_${i}`, `Created request ${i}`, new Date(base + i * 1000).toISOString());
    }
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, org_id, actor_id, actor_name, actor_role, entity_type, entity_id, action, summary, created_at)
         VALUES ('aud_b_0', 'org_b', 'u_admin_b', 'Admin B', 'admin', 'purchase_request', 'pr_b', 'pr.created', 'Secret Beta Event', ?)`,
      )
      .run(new Date(base + 9999).toISOString());

    // Blocked roles -> 403
    for (const u of ['empA', 'whA', 'venA']) {
      expect((await app.request('/org/audit-logs', { headers: { 'x-user': u } }, env)).status).toBe(403);
    }

    // Allowed roles -> 200 and strictly org-scoped
    for (const u of ['adminA', 'finA', 'mgrA']) {
      const res = await app.request('/org/audit-logs', { headers: { 'x-user': u } }, env);
      expect(res.status).toBe(200);
      const rows = ((await res.json()) as { data: Array<{ id: string }> }).data;
      expect(rows).toHaveLength(4);
      expect(rows.some((r) => r.id === 'aud_b_0')).toBe(false);
    }

    // Search + pagination
    const page1 = ((await (await app.request('/org/audit-logs?limit=2&offset=0', { headers: { 'x-user': 'adminA' } }, env)).json()) as { data: Array<{ id: string }> }).data;
    const page2 = ((await (await app.request('/org/audit-logs?limit=2&offset=2', { headers: { 'x-user': 'adminA' } }, env)).json()) as { data: Array<{ id: string }> }).data;
    expect(page1.map((r) => r.id)).toEqual(['aud_a_3', 'aud_a_2']);
    expect(page2.map((r) => r.id)).toEqual(['aud_a_1', 'aud_a_0']);

    const searchRes = ((await (await app.request('/org/audit-logs?search=request%202', { headers: { 'x-user': 'adminA' } }, env)).json()) as { data: Array<{ id: string }> }).data;
    expect(searchRes.map((r) => r.id)).toEqual(['aud_a_2']);
  });

  it('allows only verified ADMIN_EMAIL to invite, promote, demote, remove, or revoke admin role', async () => {
    const { d1, sqlite } = createTestD1();
    const users = seedOrgs(sqlite);
    const app = makeApp({
      ...users,
      // A promoted co-admin who is NOT the designated ADMIN_EMAIL
      coAdminA: {
        userId: 'u_emp_a',
        email: 'emp@a.test',
        name: 'Employee A',
        orgId: 'org_a',
        orgName: 'Alpha',
        role: 'admin' as Role,
      },
    });
    const env: Env = { ...makeEnv(d1), ADMIN_EMAIL: 'admin@a.test' };

    // 1) Owner (verified ADMIN_EMAIL) CAN invite a teammate as admin
    const ownerInvRes = await app.request(
      '/org/invites',
      {
        method: 'POST',
        headers: { 'x-user': 'adminA', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'co-admin@acme.test', role: 'admin' }),
      },
      env,
    );
    expect(ownerInvRes.status).toBe(201);
    const ownerInvBody = (await ownerInvRes.json()) as { data: { id: string; role: string } };
    expect(ownerInvBody.data.role).toBe('admin');

    // 2) Owner CAN promote an employee to admin
    const ownerPromoteRes = await app.request(
      '/org/members/m_emp_a',
      {
        method: 'PATCH',
        headers: { 'x-user': 'adminA', 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      },
      env,
    );
    expect(ownerPromoteRes.status).toBe(200);

    // 3) Co-admin (NOT ADMIN_EMAIL) CANNOT invite anyone as admin
    const coInvRes = await app.request(
      '/org/invites',
      {
        method: 'POST',
        headers: { 'x-user': 'coAdminA', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'sneaky@acme.test', role: 'admin' }),
      },
      env,
    );
    expect(coInvRes.status).toBe(403);
    expect(((await coInvRes.json()) as { error: { code: string } }).error.code).toBe(
      'ADMIN_EMAIL_RESTRICTED',
    );

    // 4) Co-admin CANNOT resend or revoke an admin invite
    const coResendRes = await app.request(
      `/org/invites/${ownerInvBody.data.id}/resend`,
      {
        method: 'POST',
        headers: { 'x-user': 'coAdminA' },
      },
      env,
    );
    expect(coResendRes.status).toBe(403);

    const coRevokeRes = await app.request(
      `/org/invites/${ownerInvBody.data.id}`,
      {
        method: 'DELETE',
        headers: { 'x-user': 'coAdminA' },
      },
      env,
    );
    expect(coRevokeRes.status).toBe(403);

    // 5) Co-admin CANNOT promote another member to admin
    const coPromoteRes = await app.request(
      '/org/members/m_mgr_a',
      {
        method: 'PATCH',
        headers: { 'x-user': 'coAdminA', 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      },
      env,
    );
    expect(coPromoteRes.status).toBe(403);

    // 6) Co-admin CANNOT demote or remove the owner admin
    const coDemoteOwner = await app.request(
      '/org/members/m_admin_a',
      {
        method: 'PATCH',
        headers: { 'x-user': 'coAdminA', 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'manager' }),
      },
      env,
    );
    expect(coDemoteOwner.status).toBe(403);

    const coRemoveOwner = await app.request(
      '/org/members/m_admin_a',
      {
        method: 'DELETE',
        headers: { 'x-user': 'coAdminA' },
      },
      env,
    );
    expect(coRemoveOwner.status).toBe(403);

    // 7) Owner CAN demote the co-admin back to employee, and revoke the admin invite
    const ownerDemoteCo = await app.request(
      '/org/members/m_emp_a',
      {
        method: 'PATCH',
        headers: { 'x-user': 'adminA', 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'employee' }),
      },
      env,
    );
    expect(ownerDemoteCo.status).toBe(200);

    const ownerRevokeRes = await app.request(
      `/org/invites/${ownerInvBody.data.id}`,
      {
        method: 'DELETE',
        headers: { 'x-user': 'adminA' },
      },
      env,
    );
    expect(ownerRevokeRes.status).toBe(200);

    // 8) Last active admin still protected
    const demoteSelf = await app.request(
      '/org/members/m_admin_a',
      {
        method: 'PATCH',
        headers: { 'x-user': 'adminA', 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'manager' }),
      },
      env,
    );
    expect(demoteSelf.status).toBe(409);

    // 9) Production without ADMIN_EMAIL fails closed
    const noAdminEnv: Env = makeEnv(d1);
    const failClosedInv = await app.request(
      '/org/invites',
      {
        method: 'POST',
        headers: { 'x-user': 'adminA', 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'anyone@acme.test', role: 'admin' }),
      },
      noAdminEnv,
    );
    expect(failClosedInv.status).toBe(403);
  });
});
