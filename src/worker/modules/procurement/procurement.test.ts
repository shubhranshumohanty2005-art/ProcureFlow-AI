import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv, Env } from '../../env.ts';
import { sha256Hex } from '../../lib/crypto.ts';
import {
  PR_TRANSITIONS,
  assertTransition,
  canSelfApprove,
  canTransition,
} from '@shared/state-machines.ts';
import {
  computeBottleneckAnalytics,
  computeBudgetReleaseOnCancel,
  computeBudgetUtilization,
  computePrTotals,
  detectDuplicatesPure,
  matchApprovalRulesPure,
  pickApproverForPlan,
  type ApprovalRuleRow,
  type OrgMemberCandidate,
} from './service.ts';

type ProcTableKey =
  | 'departments'
  | 'orgMemberships'
  | 'users'
  | 'approvalRules'
  | 'emailApprovalTokens'
  | 'approvalSteps'
  | 'purchaseRequests'
  | 'purchaseRequestItems'
  | 'budgets';

const procStore: Record<ProcTableKey, Record<string, unknown>[]> = {
  departments: [],
  orgMemberships: [],
  users: [],
  approvalRules: [],
  emailApprovalTokens: [],
  approvalSteps: [],
  purchaseRequests: [],
  purchaseRequestItems: [],
  budgets: [],
};

function resetProcStore() {
  for (const k of Object.keys(procStore) as ProcTableKey[]) {
    procStore[k] = [];
  }
}

function getProcTableKey(t: unknown): ProcTableKey {
  const name =
    t && typeof t === 'object' ? (t as Record<symbol, string>)[Symbol.for('drizzle:Name')] : '';
  switch (name) {
    case 'departments':
      return 'departments';
    case 'org_memberships':
      return 'orgMemberships';
    case 'users':
      return 'users';
    case 'approval_rules':
      return 'approvalRules';
    case 'email_approval_tokens':
      return 'emailApprovalTokens';
    case 'approval_steps':
      return 'approvalSteps';
    case 'purchase_requests':
      return 'purchaseRequests';
    case 'purchase_request_items':
      return 'purchaseRequestItems';
    case 'budgets':
      return 'budgets';
    default:
      throw new Error(`Unexpected table: ${String(name)}`);
  }
}

function extractProcConds(expr: unknown): { col: string; op: 'eq' | 'isNull'; val?: unknown }[] {
  if (!expr || typeof expr !== 'object') return [];
  const chunks = (expr as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return [];
  const out: { col: string; op: 'eq' | 'isNull'; val?: unknown }[] = [];
  let pendingCol: string | null = null;
  for (const chunk of chunks) {
    if (chunk && typeof chunk === 'object' && 'queryChunks' in chunk) {
      out.push(...extractProcConds(chunk));
      continue;
    }
    if (chunk && typeof chunk === 'object' && 'name' in chunk && 'table' in chunk) {
      const snake = (chunk as { name: string }).name;
      pendingCol = snake.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
      continue;
    }
    if (chunk && typeof chunk === 'object' && 'value' in chunk) {
      const val = (chunk as { value: unknown }).value;
      if (Array.isArray(val) && val.some((s) => typeof s === 'string' && s.toLowerCase().includes('is null'))) {
        if (pendingCol) {
          out.push({ col: pendingCol, op: 'isNull' });
          pendingCol = null;
        }
        continue;
      }
      if (pendingCol && !Array.isArray(val)) {
        out.push({ col: pendingCol, op: 'eq', val });
        pendingCol = null;
      }
    }
  }
  return out;
}

function matchesProc(row: Record<string, unknown>, expr: unknown): boolean {
  return extractProcConds(expr).every((c) =>
    c.op === 'isNull' ? row[c.col] === null || row[c.col] === undefined : row[c.col] === c.val,
  );
}

vi.mock('../../db/client.ts', async () => {
  const actual = await vi.importActual('../../db/client.ts');
  return {
    ...(actual as Record<string, unknown>),
    getDb: () => ({
      select: () => {
        let key: ProcTableKey | null = null;
        let whereExpr: unknown;
        const run = () =>
          key ? procStore[key].filter((r) => (whereExpr ? matchesProc(r, whereExpr) : true)) : [];
        const chain = {
          from(t: unknown) {
            key = getProcTableKey(t);
            return chain;
          },
          innerJoin() {
            return chain;
          },
          where(e: unknown) {
            whereExpr = e;
            return chain;
          },
          orderBy() {
            return chain;
          },
          all: async () => run(),
          get: async () => run()[0] ?? undefined,
        };
        return chain;
      },
      insert: (t: unknown) => {
        const key = getProcTableKey(t);
        return {
          values: async (val: Record<string, unknown>) => {
            procStore[key].push({ ...val });
          },
        };
      },
      update: (t: unknown) => {
        const key = getProcTableKey(t);
        let patch: Record<string, unknown> = {};
        let whereExpr: unknown;
        const apply = () => {
          const updated: Record<string, unknown>[] = [];
          for (const row of procStore[key]) {
            if (whereExpr ? matchesProc(row, whereExpr) : true) {
              Object.assign(row, patch);
              updated.push({ ...row });
            }
          }
          return updated;
        };
        const chain = {
          set(p: Record<string, unknown>) {
            patch = p;
            return chain;
          },
          where(e: unknown) {
            whereExpr = e;
            return chain;
          },
          returning: () => ({
            get: async () => apply()[0] ?? undefined,
            all: async () => apply(),
          }),
          then: (res: (v: unknown) => void, rej: (e: unknown) => void) =>
            Promise.resolve(apply()).then(res, rej),
        };
        return chain;
      },
      delete: (t: unknown) => {
        const key = getProcTableKey(t);
        return {
          where: async (e: unknown) => {
            procStore[key] = procStore[key].filter((r) => !matchesProc(r, e));
          },
        };
      },
    }),
  };
});

vi.mock('../../services/audit.ts', () => ({
  logAudit: vi.fn(async () => undefined),
  createNotification: vi.fn(async () => undefined),
}));

vi.mock('../../services/redis-cache.ts', () => ({
  invalidateOrgCache: vi.fn(async () => undefined),
  withCache: async (_env: unknown, _key: unknown, _ttl: number, fn: () => Promise<unknown>) => ({
    value: await fn(),
    cached: false,
  }),
}));

import { procurementRoutes } from './routes.ts';

describe('computePrTotals (integer paise server calculation)', () => {
  it('computes exact line item totals and overall PR total in integer paise', () => {
    const result = computePrTotals([
      {
        itemName: 'MacBook Pro 14"',
        category: 'IT Hardware',
        quantity: 3,
        unit: 'units',
        estimatedUnitPricePaise: 19999900,
      },
      {
        itemName: 'USB-C Dock',
        category: 'IT Hardware',
        quantity: 3,
        unit: 'units',
        estimatedUnitPricePaise: 1499950,
      },
    ]);

    expect(result.items[0]?.estimatedTotalPaise).toBe(59999700);
    expect(result.items[1]?.estimatedTotalPaise).toBe(4499850);
    expect(result.estimatedTotalPaise).toBe(64499550);
    expect(Number.isInteger(result.estimatedTotalPaise)).toBe(true);
  });

  it('rejects empty items, negative prices, and non-integer quantities', () => {
    expect(() => computePrTotals([])).toThrow();
    expect(() =>
      computePrTotals([
        {
          itemName: 'Bad',
          category: 'IT Hardware',
          quantity: 1,
          unit: 'units',
          estimatedUnitPricePaise: -100,
        },
      ]),
    ).toThrow();
    expect(() =>
      computePrTotals([
        {
          itemName: 'Float qty',
          category: 'IT Hardware',
          quantity: 1.5,
          unit: 'units',
          estimatedUnitPricePaise: 1000,
        },
      ]),
    ).toThrow();
  });
});

describe('detectDuplicatesPure (deterministic duplicate detector)', () => {
  const activePrs = [
    {
      id: 'pr_1',
      prNumber: 'PR-2026-0001',
      title: 'Dell Monitors',
      status: 'pending_approval',
      category: 'IT Hardware',
      departmentId: 'dept_eng',
      departmentName: 'Engineering',
      itemName: 'Dell UltraSharp 27 Monitor',
      sku: 'DEL-U2723',
      quantity: 4,
      estimatedTotalPaise: 16800000,
      createdAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 'pr_self',
      prNumber: 'PR-2026-0002',
      title: 'Self PR',
      status: 'draft',
      category: 'IT Hardware',
      departmentId: 'dept_eng',
      departmentName: 'Engineering',
      itemName: 'Mechanical Keyboard',
      sku: 'KEY-K2',
      quantity: 1,
      estimatedTotalPaise: 900000,
      createdAt: '2026-12-02T10:00:00Z',
    },
  ];

  const openPos = [
    {
      id: 'po_1',
      poNumber: 'PO-2026-0100',
      status: 'issued',
      departmentId: 'dept_ops',
      departmentName: 'Operations',
      itemName: 'A4 Copier Paper 75gsm',
      sku: 'PAP-A4-75',
      quantity: 50,
      totalPaise: 1500000,
      createdAt: '2026-12-05T10:00:00Z',
    },
  ];

  const inventory = [
    {
      id: 'inv_1',
      sku: 'DEL-U2723',
      name: 'Dell UltraSharp 27 Monitor',
      category: 'IT Hardware',
      currentStock: 6,
      reorderPoint: 2,
      unit: 'units',
      departmentId: 'dept_design',
      departmentName: 'Design',
      warehouseLocation: 'BLR-B2',
      spareStockFlag: true,
    },
    {
      id: 'inv_empty',
      sku: 'DEL-EMPTY',
      name: 'Dell UltraSharp 27 Monitor Spare',
      category: 'IT Hardware',
      currentStock: 0,
      reorderPoint: 2,
      unit: 'units',
      departmentId: 'dept_design',
      departmentName: 'Design',
      warehouseLocation: 'BLR-B2',
      spareStockFlag: true,
    },
  ];

  it('detects active PR and spare inventory in another department by exact SKU', () => {
    const result = detectDuplicatesPure(
      [{ itemName: 'Monitor', sku: 'del-u2723', category: 'IT Hardware' }],
      {
        activePrs,
        openPos,
        inventory,
        requesterDepartmentId: 'dept_eng',
      },
    );

    expect(result.hasWarning).toBe(true);
    expect(result.matches.some((m) => m.sourceType === 'active_pr' && m.reference === 'PR-2026-0001')).toBe(true);
    expect(result.matches.some((m) => m.sourceType === 'spare_inventory' && m.departmentName === 'Design')).toBe(true);
    expect(result.matches.some((m) => m.entityId === 'inv_empty')).toBe(false);
    expect(result.matches[0]?.matchType).toBe('exact_sku');
  });

  it('detects open PO by similar name', () => {
    const result = detectDuplicatesPure(
      [{ itemName: 'A4 Copier Paper 75gsm Box', sku: null, category: 'Office Supplies' }],
      { activePrs, openPos, inventory, requesterDepartmentId: 'dept_eng' },
    );
    expect(result.hasWarning).toBe(true);
    expect(result.matches[0]?.sourceType).toBe('open_po');
    expect(result.matches[0]?.reference).toBe('PO-2026-0100');
  });

  it('excludes current PR id when re-checking on submit', () => {
    const result = detectDuplicatesPure(
      [{ itemName: 'Mechanical Keyboard', sku: 'KEY-K2', category: 'IT Hardware' }],
      {
        activePrs,
        openPos,
        inventory,
        requesterDepartmentId: 'dept_eng',
        excludePrId: 'pr_self',
      },
    );
    expect(result.hasWarning).toBe(false);
    expect(result.matchCount).toBe(0);
  });

  it('returns no warning for unrelated items', () => {
    const result = detectDuplicatesPure(
      [{ itemName: 'Industrial Forklift Battery', sku: 'BAT-999', category: 'Manufacturing' }],
      { activePrs, openPos, inventory, requesterDepartmentId: 'dept_eng' },
    );
    expect(result.hasWarning).toBe(false);
    expect(result.matches).toHaveLength(0);
  });
});

describe('matchApprovalRulesPure & self-approval guard', () => {
  const rules: ApprovalRuleRow[] = [
    {
      id: 'rul_1',
      name: 'Manager <= 50k',
      departmentId: null,
      category: null,
      minAmountPaise: 0,
      maxAmountPaise: 5_000_000,
      approverRole: 'manager',
      specificUserId: null,
      autoEscalateHours: 24,
      priority: 10,
      isActive: true,
    },
    {
      id: 'rul_2',
      name: 'Manager Tier (>50k)',
      departmentId: null,
      category: null,
      minAmountPaise: 5_000_001,
      maxAmountPaise: null,
      approverRole: 'manager',
      specificUserId: null,
      autoEscalateHours: 24,
      priority: 10,
      isActive: true,
    },
    {
      id: 'rul_3',
      name: 'Finance Tier (>50k)',
      departmentId: null,
      category: null,
      minAmountPaise: 5_000_001,
      maxAmountPaise: null,
      approverRole: 'finance',
      specificUserId: null,
      autoEscalateHours: 48,
      priority: 20,
      isActive: true,
    },
    {
      id: 'rul_inactive',
      name: 'Inactive Admin Rule',
      departmentId: null,
      category: null,
      minAmountPaise: 0,
      maxAmountPaise: null,
      approverRole: 'admin',
      specificUserId: null,
      autoEscalateHours: 12,
      priority: 1,
      isActive: false,
    },
    {
      id: 'rul_it_special',
      name: 'IT Hardware VP',
      departmentId: 'dept_eng',
      category: 'IT Hardware',
      minAmountPaise: 10_000_000,
      maxAmountPaise: null,
      approverRole: 'admin',
      specificUserId: 'usr_admin',
      autoEscalateHours: 12,
      priority: 30,
      isActive: true,
    },
  ];

  it('matches single manager rule under threshold and skips inactive rules', () => {
    const plans = matchApprovalRulesPure(rules, {
      amountPaise: 3_000_000,
      departmentId: 'dept_eng',
      category: 'Office Supplies',
    });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.approverRole).toBe('manager');
  });

  it('matches multi-step manager -> finance -> admin rules by priority for large IT Hardware PR', () => {
    const plans = matchApprovalRulesPure(rules, {
      amountPaise: 15_000_000,
      departmentId: 'dept_eng',
      category: 'IT Hardware',
    });
    expect(plans.map((p) => p.approverRole)).toEqual(['manager', 'finance', 'admin']);
  });

  it('falls back to default manager + finance when no org rules are configured', () => {
    const plans = matchApprovalRulesPure([], {
      amountPaise: 8_000_000,
      departmentId: 'dept_ops',
      category: 'Logistics',
    });
    expect(plans.map((p) => p.approverRole)).toEqual(['manager', 'finance']);
  });

  it('strictly blocks self-approval when selecting approvers', () => {
    const members: OrgMemberCandidate[] = [
      {
        userId: 'usr_mgr',
        name: 'Self Manager',
        email: 'mgr@example.com',
        role: 'manager',
        departmentId: 'dept_eng',
        status: 'active',
      },
      {
        userId: 'usr_admin',
        name: 'Other Admin',
        email: 'admin@example.com',
        role: 'admin',
        departmentId: null,
        status: 'active',
      },
    ];

    expect(canSelfApprove('usr_mgr', 'usr_mgr')).toBe(false);
    expect(canSelfApprove('usr_mgr', 'usr_admin')).toBe(true);

    const chosen = pickApproverForPlan(
      {
        ruleId: 'rul_1',
        ruleName: 'Manager approval',
        approverRole: 'manager',
        specificUserId: 'usr_mgr',
        autoEscalateHours: 24,
        priority: 10,
      },
      members,
      'usr_mgr',
      'dept_eng',
    );
    expect(chosen?.userId).toBe('usr_admin');
  });
});

describe('PR state machine illegal transitions', () => {
  it('enforces valid lifecycle and rejects illegal jumps', () => {
    expect(canTransition(PR_TRANSITIONS, 'draft', 'pending_approval')).toBe(true);
    expect(canTransition(PR_TRANSITIONS, 'pending_approval', 'approved')).toBe(true);
    expect(canTransition(PR_TRANSITIONS, 'pending_approval', 'rejected')).toBe(true);
    expect(canTransition(PR_TRANSITIONS, 'draft', 'approved')).toBe(false);
    expect(canTransition(PR_TRANSITIONS, 'rejected', 'approved')).toBe(false);
    expect(canTransition(PR_TRANSITIONS, 'cancelled', 'pending_approval')).toBe(false);
    expect(() => assertTransition('PR', PR_TRANSITIONS, 'draft', 'approved')).toThrow();
    expect(() => assertTransition('PR', PR_TRANSITIONS, 'completed', 'cancelled')).toThrow();
  });
});

describe('Budget utilization & bottleneck analytics', () => {
  it('computes utilization %, remaining paise, and alert flags accurately', () => {
    const util = computeBudgetUtilization({
      allocatedPaise: 10_000_000,
      committedPaise: 3_500_000,
      spentPaise: 5_000_000,
      alertThresholdPct: 80,
    });
    expect(util.utilizedPaise).toBe(8_500_000);
    expect(util.remainingPaise).toBe(1_500_000);
    expect(util.utilizationPct).toBe(85);
    expect(util.isAlert).toBe(true);
    expect(util.isOverBudget).toBe(false);
  });

  it('computes cycle time, aging buckets, and slowest approvers', () => {
    const nowMs = new Date('2026-12-10T12:00:00Z').getTime();
    const analytics = computeBottleneckAnalytics(
      [
        {
          id: 's1',
          entityId: 'pr1',
          approverId: 'u1',
          approverRole: 'manager',
          status: 'approved',
          createdAt: '2026-12-08T00:00:00Z',
          decisionAt: '2026-12-08T10:00:00Z', // 10h
        },
        {
          id: 's2',
          entityId: 'pr2',
          approverId: 'u2',
          approverRole: 'finance',
          status: 'approved',
          createdAt: '2026-12-08T00:00:00Z',
          decisionAt: '2026-12-09T06:00:00Z', // 30h
        },
        {
          id: 's3',
          entityId: 'pr3',
          approverId: 'u2',
          approverRole: 'finance',
          status: 'pending',
          createdAt: '2026-12-07T00:00:00Z', // 84h old (>72h)
          decisionAt: null,
        },
      ],
      [
        { id: 'pr1', departmentId: 'd1', estimatedTotalPaise: 100000, status: 'approved' },
        { id: 'pr2', departmentId: 'd2', estimatedTotalPaise: 200000, status: 'approved' },
        { id: 'pr3', departmentId: 'd2', estimatedTotalPaise: 500000, status: 'pending_approval' },
      ],
      new Map([
        ['u1', { name: 'Priya', role: 'manager' }],
        ['u2', { name: 'Rohan', role: 'finance' }],
      ]),
      new Map([
        ['d1', 'Engineering'],
        ['d2', 'Operations'],
      ]),
      nowMs,
    );

    expect(analytics.summary.avgCycleTimeHours).toBe(20);
    expect(analytics.summary.medianCycleTimeHours).toBe(20);
    expect(analytics.summary.pendingCount).toBe(1);
    expect(analytics.summary.overdueCount).toBe(1);
    expect(analytics.agingBuckets.find((b) => b.bucket === '> 72h')?.count).toBe(1);
    expect(analytics.slowestApprovers[0]?.name).toBe('Rohan');
    expect(analytics.slowestDepartments[0]?.departmentName).toBe('Operations');
  });

  it('excludes vendor and non-approver specificUserId when picking approvers', () => {
    const members: OrgMemberCandidate[] = [
      {
        userId: 'usr_vendor',
        name: 'External Vendor',
        email: 'v@vendor.test',
        role: 'vendor',
        departmentId: null,
        status: 'active',
      },
      {
        userId: 'usr_emp',
        name: 'Regular Employee',
        email: 'e@company.test',
        role: 'employee',
        departmentId: 'dept_eng',
        status: 'active',
      },
      {
        userId: 'usr_fin',
        name: 'Finance Lead',
        email: 'f@company.test',
        role: 'finance',
        departmentId: null,
        status: 'active',
      },
    ];

    const pickedVendor = pickApproverForPlan(
      {
        ruleId: 'r1',
        ruleName: 'Rule',
        approverRole: 'manager',
        specificUserId: 'usr_vendor',
        autoEscalateHours: 24,
        priority: 10,
      },
      members,
      'usr_req',
      'dept_eng',
    );
    expect(pickedVendor?.userId).toBe('usr_fin');

    const pickedEmp = pickApproverForPlan(
      {
        ruleId: 'r2',
        ruleName: 'Rule',
        approverRole: 'manager',
        specificUserId: 'usr_emp',
        autoEscalateHours: 24,
        priority: 10,
      },
      members,
      'usr_req',
      'dept_eng',
    );
    expect(pickedEmp?.userId).toBe('usr_fin');
  });

  it('computes budget committed release when approved/rfq_sent PR is cancelled', () => {
    expect(computeBudgetReleaseOnCancel('approved', 500_000, 200_000)).toBe(300_000);
    expect(computeBudgetReleaseOnCancel('rfq_sent', 100_000, 250_000)).toBe(0);
    expect(computeBudgetReleaseOnCancel('draft', 500_000, 200_000)).toBe(500_000);
    expect(computeBudgetReleaseOnCancel('pending_approval', 500_000, 200_000)).toBe(500_000);
  });
});

describe('procurementRoutes RBAC & cross-tenant isolation', () => {
  const procEnv: Env = {
    DB: {} as D1Database,
    AI: {} as Ai,
    ENVIRONMENT: 'test',
    APP_URL: 'http://localhost:5173',
    DEMO_MODE: 'false',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
  };

  function makeProcApp(role: 'admin' | 'employee' | 'manager' | 'finance' | 'warehouse' | 'vendor', userId = 'usr_actor', orgId = 'org_a') {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('requestId', 'req-proc-test');
      c.set('user', {
        id: userId,
        firebaseUid: null,
        email: `${userId}@example.com`,
        name: userId,
        avatarUrl: null,
        emailVerified: true,
        telegramChatId: null,
      });
      c.set('tenant', {
        orgId,
        orgName: 'Org A',
        orgSlug: 'org-a',
        role,
        departmentId: 'dept_a',
        vendorId: role === 'vendor' ? 'vnd_1' : null,
      });
      c.set('isDemoAuth', false);
      await next();
    });
    app.route('/procurement', procurementRoutes);
    return app;
  }

  beforeEach(() => {
    resetProcStore();
  });

  it('blocks vendor role from internal PRs, duplicate checks, approvals, and bottlenecks', async () => {
    const app = makeProcApp('vendor', 'usr_vendor', 'org_a');
    for (const path of [
      '/procurement/requests',
      '/procurement/requests/pr_1',
      '/procurement/requests/check-duplicates?itemName=laptop',
      '/procurement/approvals/pending',
      '/procurement/analytics/bottlenecks',
    ]) {
      const res = await app.request(path, { method: 'GET' }, procEnv);
      expect(res.status).toBe(403);
    }
    const postRes = await app.request(
      '/procurement/requests',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      procEnv,
    );
    expect(postRes.status).toBe(403);
  });

  it('rejects cross-org departmentId, cross-org specificUserId, and vendor role when creating approval rules', async () => {
    procStore.departments.push({ id: 'dept_b', orgId: 'org_b', name: 'Other Org Dept', code: 'OB' });
    procStore.orgMemberships.push({
      id: 'mem_b',
      orgId: 'org_b',
      userId: 'usr_other_org',
      role: 'manager',
      status: 'active',
    });

    const app = makeProcApp('admin', 'usr_admin', 'org_a');

    const vendorRule = await app.request(
      '/procurement/rules',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Vendor Rule',
          minAmountPaise: 0,
          approverRole: 'vendor',
        }),
      },
      procEnv,
    );
    expect(vendorRule.status).toBe(400);

    const crossDeptRule = await app.request(
      '/procurement/rules',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Cross Org Dept Rule',
          departmentId: 'dept_b',
          minAmountPaise: 0,
          approverRole: 'manager',
        }),
      },
      procEnv,
    );
    expect(crossDeptRule.status).toBe(400);

    const crossUserRule = await app.request(
      '/procurement/rules',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Cross Org User Rule',
          specificUserId: 'usr_other_org',
          minAmountPaise: 0,
          approverRole: 'manager',
        }),
      },
      procEnv,
    );
    expect(crossUserRule.status).toBe(400);
  });

  it('blocks revoked/disabled approvers on POST /email-approvals/:token/decide', async () => {
    const rawToken = 'valid-email-approval-token-123456';
    procStore.emailApprovalTokens.push({
      id: 'eat_1',
      orgId: 'org_a',
      approvalStepId: 'aps_1',
      tokenHash: await sha256Hex(rawToken),
      approverId: 'usr_revoked',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      usedAt: null,
      decision: null,
    });
    procStore.approvalSteps.push({
      id: 'aps_1',
      orgId: 'org_a',
      entityType: 'purchase_request',
      entityId: 'pr_1',
      stepOrder: 1,
      approverId: 'usr_revoked',
      approverRole: 'manager',
      status: 'pending',
    });
    procStore.purchaseRequests.push({
      id: 'pr_1',
      orgId: 'org_a',
      prNumber: 'PR-2026-0001',
      requesterId: 'usr_emp',
      departmentId: 'dept_a',
      estimatedTotalPaise: 100_000,
      status: 'pending_approval',
    });
    procStore.orgMemberships.push({
      id: 'mem_revoked',
      orgId: 'org_a',
      userId: 'usr_revoked',
      role: 'manager',
      status: 'disabled',
    });

    const app = makeProcApp('employee', 'usr_anon', 'org_a');
    const res = await app.request(
      `/procurement/email-approvals/${rawToken}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved' }),
      },
      procEnv,
    );
    expect(res.status).toBe(403);
    expect(procStore.emailApprovalTokens[0]?.usedAt).toBeNull();
  });
});
