import { describe, expect, it } from 'vitest';
import {
  PR_TRANSITIONS,
  assertTransition,
  canSelfApprove,
  canTransition,
} from '@shared/state-machines.ts';
import {
  computeBottleneckAnalytics,
  computeBudgetUtilization,
  computePrTotals,
  detectDuplicatesPure,
  matchApprovalRulesPure,
  pickApproverForPlan,
  type ApprovalRuleRow,
  type OrgMemberCandidate,
} from './service.ts';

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
});
