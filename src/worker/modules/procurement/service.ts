import type { Role, PrStatus } from '@shared/constants.ts';
import { EMAIL_APPROVAL_POLICY } from '@shared/constants.ts';
import { AUDIT_ACTIONS, NOTIFICATION_TYPES } from '@shared/events.ts';
import { formatINR } from '@shared/money.ts';
import { PR_TRANSITIONS, assertTransition, canSelfApprove } from '@shared/state-machines.ts';
import { eq, and, inArray, asc, isNull, sql } from 'drizzle-orm';
import type { Env } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { generateOpaqueToken, sha256Hex } from '../../lib/crypto.ts';
import { generateId, nowIso } from '../../lib/http.ts';
import { createNotification, logAudit } from '../../services/audit.ts';
import { buildApprovalEmailHtml, sendEmail } from '../../services/email.ts';

// ============================================================
// Pure Domain Types & Helpers (unit-testable without D1)
// ============================================================

export interface PrLineItemInput {
  itemName: string;
  sku?: string | null;
  description?: string | null;
  category: string;
  quantity: number;
  unit: string;
  estimatedUnitPricePaise: number;
  inventoryItemId?: string | null;
}

export interface ComputedPrItem extends PrLineItemInput {
  estimatedTotalPaise: number;
}

export interface ComputedPrTotals {
  items: ComputedPrItem[];
  estimatedTotalPaise: number;
}

export function computePrTotals(items: PrLineItemInput[]): ComputedPrTotals {
  if (items.length === 0) {
    throw new Error('At least one line item is required');
  }
  let overallTotalPaise = 0;
  const computed: ComputedPrItem[] = items.map((item) => {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error(`Invalid quantity for "${item.itemName}"`);
    }
    if (!Number.isInteger(item.estimatedUnitPricePaise) || item.estimatedUnitPricePaise < 0) {
      throw new Error(`Invalid unit price (paise) for "${item.itemName}"`);
    }
    const lineTotal = item.quantity * item.estimatedUnitPricePaise;
    if (!Number.isSafeInteger(lineTotal)) {
      throw new Error(`Line total overflow for "${item.itemName}"`);
    }
    overallTotalPaise += lineTotal;
    return {
      ...item,
      estimatedTotalPaise: lineTotal,
    };
  });

  if (!Number.isSafeInteger(overallTotalPaise)) {
    throw new Error('Purchase request total overflow');
  }

  return {
    items: computed,
    estimatedTotalPaise: overallTotalPaise,
  };
}

export interface DuplicateCandidatePr {
  id: string;
  prNumber: string;
  title: string;
  status: string;
  category: string;
  departmentId: string;
  departmentName?: string;
  itemName: string;
  sku?: string | null;
  quantity: number;
  estimatedTotalPaise: number;
  createdAt: string;
}

export interface DuplicateCandidatePo {
  id: string;
  poNumber: string;
  status: string;
  departmentId: string;
  departmentName?: string;
  itemName: string;
  sku?: string | null;
  quantity: number;
  totalPaise: number;
  createdAt: string;
}

export interface DuplicateCandidateInventory {
  id: string;
  sku: string;
  name: string;
  category: string;
  currentStock: number;
  reorderPoint: number;
  unit: string;
  departmentId: string | null;
  departmentName?: string;
  warehouseLocation: string | null;
  spareStockFlag: boolean;
}

export interface DuplicateMatch {
  sourceType: 'active_pr' | 'open_po' | 'spare_inventory';
  entityId: string;
  reference: string;
  itemName: string;
  sku: string | null;
  departmentId: string | null;
  departmentName: string | null;
  quantity: number;
  status: string;
  matchType: 'exact_sku' | 'exact_name' | 'similar_name';
  score: number;
  reason: string;
  amountPaise?: number;
  warehouseLocation?: string | null;
}

export interface DuplicateWarning {
  hasWarning: boolean;
  matchCount: number;
  summary: string;
  matches: DuplicateMatch[];
}

const ACTIVE_PR_STATUSES = ['draft', 'pending_approval', 'approved', 'rfq_sent', 'ordered'] as const;
const OPEN_PO_STATUSES = ['draft', 'issued', 'acknowledged', 'partially_received'] as const;

const STOP_WORDS = new Set([
  'the',
  'for',
  'and',
  'with',
  'from',
  'pro',
  'new',
  'pack',
  'set',
  'unit',
  'units',
  'pcs',
  'box',
]);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value: string): Set<string> {
  const tokens = normalizeText(value)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function compareItemText(
  query: { itemName: string; sku?: string | null; category?: string | null },
  candidate: { itemName: string; sku?: string | null; category?: string | null },
): { matchType: 'exact_sku' | 'exact_name' | 'similar_name'; score: number } | null {
  const qSku = query.sku?.trim().toLowerCase();
  const cSku = candidate.sku?.trim().toLowerCase();
  if (qSku && cSku && qSku === cSku) {
    return { matchType: 'exact_sku', score: 1 };
  }

  const qNorm = normalizeText(query.itemName);
  const cNorm = normalizeText(candidate.itemName);
  if (!qNorm || !cNorm) return null;

  if (qNorm === cNorm) {
    return { matchType: 'exact_name', score: 0.95 };
  }

  const qTokens = tokenize(query.itemName);
  const cTokens = tokenize(candidate.itemName);
  const similarity = jaccardSimilarity(qTokens, cTokens);

  const sameCategory =
    query.category &&
    candidate.category &&
    normalizeText(query.category) === normalizeText(candidate.category);

  const containsMatch =
    (qNorm.length >= 5 && cNorm.includes(qNorm)) || (cNorm.length >= 5 && qNorm.includes(cNorm));

  if (similarity >= 0.5 || (containsMatch && (sameCategory || qNorm.length >= 8))) {
    const score = Number(Math.min(0.92, Math.max(similarity, containsMatch ? 0.72 : 0)).toFixed(2));
    return { matchType: 'similar_name', score };
  }

  return null;
}

export function detectDuplicatesPure(
  queries: { itemName: string; sku?: string | null; category?: string | null }[],
  context: {
    activePrs: DuplicateCandidatePr[];
    openPos: DuplicateCandidatePo[];
    inventory: DuplicateCandidateInventory[];
    requesterDepartmentId?: string | null;
    excludePrId?: string | null;
  },
): DuplicateWarning {
  const matches: DuplicateMatch[] = [];
  const seenKeys = new Set<string>();

  for (const query of queries) {
    if (!query.itemName.trim() && !query.sku?.trim()) continue;

    for (const pr of context.activePrs) {
      if (context.excludePrId && pr.id === context.excludePrId) continue;
      const cmp = compareItemText(query, {
        itemName: pr.itemName,
        sku: pr.sku,
        category: pr.category,
      });
      if (!cmp) continue;
      const dedupeKey = `pr:${pr.id}:${normalizeText(pr.itemName)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      matches.push({
        sourceType: 'active_pr',
        entityId: pr.id,
        reference: pr.prNumber,
        itemName: pr.itemName,
        sku: pr.sku ?? null,
        departmentId: pr.departmentId,
        departmentName: pr.departmentName ?? null,
        quantity: pr.quantity,
        status: pr.status,
        matchType: cmp.matchType,
        score: cmp.score,
        amountPaise: pr.estimatedTotalPaise,
        reason:
          cmp.matchType === 'exact_sku'
            ? `Matching SKU in active request ${pr.prNumber} (${pr.status.replace(/_/g, ' ')})`
            : `Similar item in active request ${pr.prNumber} (${pr.status.replace(/_/g, ' ')})`,
      });
    }

    for (const po of context.openPos) {
      const cmp = compareItemText(query, {
        itemName: po.itemName,
        sku: po.sku,
      });
      if (!cmp) continue;
      const dedupeKey = `po:${po.id}:${normalizeText(po.itemName)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      matches.push({
        sourceType: 'open_po',
        entityId: po.id,
        reference: po.poNumber,
        itemName: po.itemName,
        sku: po.sku ?? null,
        departmentId: po.departmentId,
        departmentName: po.departmentName ?? null,
        quantity: po.quantity,
        status: po.status,
        matchType: cmp.matchType,
        score: cmp.score,
        amountPaise: po.totalPaise,
        reason:
          cmp.matchType === 'exact_sku'
            ? `Matching SKU on open PO ${po.poNumber} (${po.status.replace(/_/g, ' ')})`
            : `Similar item already ordered on PO ${po.poNumber} (${po.status.replace(/_/g, ' ')})`,
      });
    }

    for (const inv of context.inventory) {
      if (inv.currentStock <= 0) continue;
      const isOtherDept =
        Boolean(context.requesterDepartmentId) &&
        Boolean(inv.departmentId) &&
        inv.departmentId !== context.requesterDepartmentId;
      const hasSpare = inv.spareStockFlag || inv.currentStock > inv.reorderPoint || isOtherDept;
      if (!hasSpare) continue;

      const cmp = compareItemText(query, {
        itemName: inv.name,
        sku: inv.sku,
        category: inv.category,
      });
      if (!cmp) continue;
      const dedupeKey = `inv:${inv.id}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      matches.push({
        sourceType: 'spare_inventory',
        entityId: inv.id,
        reference: inv.sku,
        itemName: inv.name,
        sku: inv.sku,
        departmentId: inv.departmentId,
        departmentName: inv.departmentName ?? null,
        quantity: inv.currentStock,
        status: inv.spareStockFlag ? 'spare_stock' : 'in_stock',
        matchType: cmp.matchType,
        score: cmp.score,
        warehouseLocation: inv.warehouseLocation,
        reason: isOtherDept
          ? `${inv.currentStock} ${inv.unit} available in ${inv.departmentName ?? 'another department'}${inv.warehouseLocation ? ` (${inv.warehouseLocation})` : ''}`
          : `${inv.currentStock} ${inv.unit} spare stock already available in inventory${inv.warehouseLocation ? ` (${inv.warehouseLocation})` : ''}`,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);

  const prCount = matches.filter((m) => m.sourceType === 'active_pr').length;
  const poCount = matches.filter((m) => m.sourceType === 'open_po').length;
  const invCount = matches.filter((m) => m.sourceType === 'spare_inventory').length;

  const parts: string[] = [];
  if (prCount > 0) parts.push(`${prCount} active PR${prCount > 1 ? 's' : ''}`);
  if (poCount > 0) parts.push(`${poCount} open PO${poCount > 1 ? 's' : ''}`);
  if (invCount > 0) parts.push(`${invCount} spare inventory item${invCount > 1 ? 's' : ''}`);

  return {
    hasWarning: matches.length > 0,
    matchCount: matches.length,
    summary:
      matches.length > 0
        ? `Potential duplicate detected: found ${parts.join(', ')}. Review before approving.`
        : 'No duplicate requests, open POs, or spare inventory found.',
    matches: matches.slice(0, 10),
  };
}

export interface ApprovalRuleRow {
  id: string;
  name: string;
  departmentId: string | null;
  category: string | null;
  minAmountPaise: number;
  maxAmountPaise: number | null;
  approverRole: string;
  specificUserId: string | null;
  autoEscalateHours: number;
  priority: number;
  isActive: boolean;
}

export interface MatchedApprovalStepPlan {
  ruleId: string | null;
  ruleName: string;
  approverRole: Role;
  specificUserId: string | null;
  autoEscalateHours: number;
  priority: number;
}

export function matchApprovalRulesPure(
  rules: ApprovalRuleRow[],
  input: {
    amountPaise: number;
    departmentId: string;
    category: string;
  },
): MatchedApprovalStepPlan[] {
  const matched = rules
    .filter((r) => r.isActive)
    .filter((r) => input.amountPaise >= r.minAmountPaise)
    .filter((r) => r.maxAmountPaise === null || input.amountPaise <= r.maxAmountPaise)
    .filter((r) => !r.departmentId || r.departmentId === input.departmentId)
    .filter(
      (r) =>
        !r.category || r.category.trim().toLowerCase() === input.category.trim().toLowerCase(),
    )
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.minAmountPaise - b.minAmountPaise;
    });

  if (matched.length === 0) {
    // Deterministic fallback routing if no rules configured yet
    const fallback: MatchedApprovalStepPlan[] = [
      {
        ruleId: null,
        ruleName: 'Default Manager Approval',
        approverRole: 'manager',
        specificUserId: null,
        autoEscalateHours: 24,
        priority: 10,
      },
    ];
    if (input.amountPaise > 5_000_000) {
      fallback.push({
        ruleId: null,
        ruleName: 'Default Finance Approval (> ₹50,000)',
        approverRole: 'finance',
        specificUserId: null,
        autoEscalateHours: 48,
        priority: 20,
      });
    }
    return fallback;
  }

  // Deduplicate identical (approverRole, specificUserId) keeping highest priority rule
  const seen = new Set<string>();
  const plans: MatchedApprovalStepPlan[] = [];
  for (const r of matched) {
    const key = `${r.approverRole}:${r.specificUserId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    plans.push({
      ruleId: r.id,
      ruleName: r.name,
      approverRole: r.approverRole as Role,
      specificUserId: r.specificUserId,
      autoEscalateHours: r.autoEscalateHours,
      priority: r.priority,
    });
  }
  return plans;
}

export interface OrgMemberCandidate {
  userId: string;
  name: string;
  email: string;
  role: string;
  departmentId: string | null;
  status: string;
}

export function pickApproverForPlan(
  plan: MatchedApprovalStepPlan,
  members: OrgMemberCandidate[],
  requesterId: string,
  departmentId: string,
): OrgMemberCandidate | null {
  const activeEligible = members.filter(
    (m) => m.status === 'active' && m.role !== 'vendor' && canSelfApprove(requesterId, m.userId),
  );

  if (plan.specificUserId) {
    const exact = activeEligible.find(
      (m) =>
        m.userId === plan.specificUserId &&
        (['admin', 'finance', 'manager'].includes(m.role) || m.role === plan.approverRole),
    );
    if (exact) return exact;
  }

  const sameDeptRole = activeEligible.find(
    (m) => m.role === plan.approverRole && m.departmentId === departmentId,
  );
  if (sameDeptRole) return sameDeptRole;

  const anyRole = activeEligible.find((m) => m.role === plan.approverRole);
  if (anyRole) return anyRole;

  // Fallback to admin, finance, or manager (still strictly excluding requester!)
  const adminFallback = activeEligible.find((m) => m.role === 'admin');
  if (adminFallback) return adminFallback;

  const financeFallback = activeEligible.find((m) => m.role === 'finance');
  if (financeFallback) return financeFallback;

  const managerFallback = activeEligible.find((m) => m.role === 'manager');
  return managerFallback ?? null;
}

export interface BudgetUtilizationSummary {
  utilizedPaise: number;
  remainingPaise: number;
  utilizationPct: number;
  spentPct: number;
  committedPct: number;
  isAlert: boolean;
  isOverBudget: boolean;
}

export function computeBudgetUtilization(budget: {
  allocatedPaise: number;
  committedPaise: number;
  spentPaise: number;
  alertThresholdPct: number;
}): BudgetUtilizationSummary {
  const utilizedPaise = budget.committedPaise + budget.spentPaise;
  const remainingPaise = budget.allocatedPaise - utilizedPaise;
  const safeAllocated = budget.allocatedPaise > 0 ? budget.allocatedPaise : 1;
  const utilizationPct = Number(((utilizedPaise / safeAllocated) * 100).toFixed(1));
  const spentPct = Number(((budget.spentPaise / safeAllocated) * 100).toFixed(1));
  const committedPct = Number(((budget.committedPaise / safeAllocated) * 100).toFixed(1));
  return {
    utilizedPaise,
    remainingPaise,
    utilizationPct,
    spentPct,
    committedPct,
    isAlert: utilizationPct >= budget.alertThresholdPct,
    isOverBudget: utilizedPaise > budget.allocatedPaise,
  };
}

export function computeBudgetReleaseOnCancel(
  prStatus: string,
  budgetCommittedPaise: number,
  prAmountPaise: number,
): number {
  if (prStatus !== 'approved' && prStatus !== 'rfq_sent') {
    return budgetCommittedPaise;
  }
  return Math.max(0, budgetCommittedPaise - prAmountPaise);
}

export interface BottleneckStepInput {
  id: string;
  entityId: string;
  approverId: string;
  approverRole: string;
  status: string;
  createdAt: string;
  decisionAt: string | null;
}

export interface BottleneckPrInput {
  id: string;
  departmentId: string;
  estimatedTotalPaise: number;
  status: string;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Number((((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2).toFixed(1));
  }
  return Number((sorted[mid] ?? 0).toFixed(1));
}

export function computeBottleneckAnalytics(
  steps: BottleneckStepInput[],
  prs: BottleneckPrInput[],
  usersById: Map<string, { name: string; role?: string }>,
  deptsById: Map<string, string>,
  nowMs: number = Date.now(),
) {
  const prMap = new Map(prs.map((p) => [p.id, p]));

  const decidedHours: number[] = [];
  let approvedCount = 0;
  let rejectedCount = 0;
  let pendingCount = 0;
  let overdueCount = 0;

  const agingBuckets = [
    { bucket: '< 24h', minHours: 0, maxHours: 24, count: 0, valuePaise: 0 },
    { bucket: '24–48h', minHours: 24, maxHours: 48, count: 0, valuePaise: 0 },
    { bucket: '48–72h', minHours: 48, maxHours: 72, count: 0, valuePaise: 0 },
    { bucket: '> 72h', minHours: 72, maxHours: Infinity, count: 0, valuePaise: 0 },
  ];

  const approverStats = new Map<
    string,
    { approverId: string; name: string; role: string; hours: number[]; pendingCount: number }
  >();
  const deptStats = new Map<
    string,
    {
      departmentId: string;
      departmentName: string;
      hours: number[];
      pendingCount: number;
      prIds: Set<string>;
      valuePaise: number;
    }
  >();

  for (const step of steps) {
    const createdMs = new Date(step.createdAt).getTime();
    if (Number.isNaN(createdMs)) continue;
    const pr = prMap.get(step.entityId);

    const aEntry = approverStats.get(step.approverId) ?? {
      approverId: step.approverId,
      name: usersById.get(step.approverId)?.name ?? 'Unknown Approver',
      role: step.approverRole,
      hours: [],
      pendingCount: 0,
    };

    const deptId = pr?.departmentId ?? 'unknown';
    const dEntry = deptStats.get(deptId) ?? {
      departmentId: deptId,
      departmentName: deptsById.get(deptId) ?? 'Unassigned',
      hours: [],
      pendingCount: 0,
      prIds: new Set<string>(),
      valuePaise: 0,
    };
    if (pr && !dEntry.prIds.has(pr.id)) {
      dEntry.prIds.add(pr.id);
      dEntry.valuePaise += pr.estimatedTotalPaise;
    }

    if (step.status === 'pending') {
      pendingCount += 1;
      aEntry.pendingCount += 1;
      dEntry.pendingCount += 1;
      const ageHours = Math.max(0, (nowMs - createdMs) / 3_600_000);
      if (ageHours >= 24) overdueCount += 1;

      const bucket = agingBuckets.find((b) => ageHours >= b.minHours && ageHours < b.maxHours);
      if (bucket) {
        bucket.count += 1;
        bucket.valuePaise += pr?.estimatedTotalPaise ?? 0;
      }
    } else if (step.status === 'approved' || step.status === 'rejected') {
      if (step.status === 'approved') approvedCount += 1;
      else rejectedCount += 1;

      if (step.decisionAt) {
        const decisionMs = new Date(step.decisionAt).getTime();
        if (!Number.isNaN(decisionMs) && decisionMs >= createdMs) {
          const hrs = (decisionMs - createdMs) / 3_600_000;
          decidedHours.push(hrs);
          aEntry.hours.push(hrs);
          dEntry.hours.push(hrs);
        }
      }
    }

    approverStats.set(step.approverId, aEntry);
    deptStats.set(deptId, dEntry);
  }

  const avgCycleTimeHours =
    decidedHours.length > 0
      ? Number((decidedHours.reduce((a, b) => a + b, 0) / decidedHours.length).toFixed(1))
      : 0;
  const medianCycleTimeHours = computeMedian(decidedHours);
  const totalDecided = approvedCount + rejectedCount;
  const approvalRatePct =
    totalDecided > 0 ? Number(((approvedCount / totalDecided) * 100).toFixed(1)) : 0;

  const slowestApprovers = Array.from(approverStats.values())
    .map((a) => ({
      approverId: a.approverId,
      name: a.name,
      role: a.role,
      decidedCount: a.hours.length,
      pendingCount: a.pendingCount,
      avgCycleTimeHours:
        a.hours.length > 0
          ? Number((a.hours.reduce((sum, v) => sum + v, 0) / a.hours.length).toFixed(1))
          : 0,
      medianCycleTimeHours: computeMedian(a.hours),
    }))
    .sort((a, b) => b.avgCycleTimeHours - a.avgCycleTimeHours || b.pendingCount - a.pendingCount);

  const slowestDepartments = Array.from(deptStats.values())
    .map((d) => ({
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      prCount: d.prIds.size,
      decidedCount: d.hours.length,
      pendingCount: d.pendingCount,
      valuePaise: d.valuePaise,
      avgCycleTimeHours:
        d.hours.length > 0
          ? Number((d.hours.reduce((sum, v) => sum + v, 0) / d.hours.length).toFixed(1))
          : 0,
      medianCycleTimeHours: computeMedian(d.hours),
    }))
    .sort((a, b) => b.avgCycleTimeHours - a.avgCycleTimeHours || b.pendingCount - a.pendingCount);

  return {
    summary: {
      avgCycleTimeHours,
      medianCycleTimeHours,
      pendingCount,
      overdueCount,
      decidedCount: totalDecided,
      approvalRatePct,
    },
    agingBuckets: agingBuckets.map(({ bucket, count, valuePaise }) => ({
      bucket,
      count,
      valuePaise,
    })),
    slowestApprovers,
    slowestDepartments,
  };
}

// ============================================================
// Database-backed Orchestration Helpers
// ============================================================

export async function runDuplicateCheckForOrg(
  d1: D1Database,
  orgId: string,
  queries: { itemName: string; sku?: string | null; category?: string | null }[],
  opts?: { requesterDepartmentId?: string | null; excludePrId?: string | null },
): Promise<DuplicateWarning> {
  const db = getDb(d1);

  const [deptRows, prRows, poRows, invRows] = await Promise.all([
    db
      .select({ id: schema.departments.id, name: schema.departments.name })
      .from(schema.departments)
      .where(eq(schema.departments.orgId, orgId))
      .all(),
    db
      .select({
        id: schema.purchaseRequests.id,
        prNumber: schema.purchaseRequests.prNumber,
        title: schema.purchaseRequests.title,
        status: schema.purchaseRequests.status,
        category: schema.purchaseRequests.category,
        departmentId: schema.purchaseRequests.departmentId,
        estimatedTotalPaise: schema.purchaseRequests.estimatedTotalPaise,
        createdAt: schema.purchaseRequests.createdAt,
        itemName: schema.purchaseRequestItems.itemName,
        sku: schema.purchaseRequestItems.sku,
        quantity: schema.purchaseRequestItems.quantity,
      })
      .from(schema.purchaseRequests)
      .innerJoin(
        schema.purchaseRequestItems,
        eq(schema.purchaseRequestItems.prId, schema.purchaseRequests.id),
      )
      .where(
        and(
          eq(schema.purchaseRequests.orgId, orgId),
          inArray(schema.purchaseRequests.status, [...ACTIVE_PR_STATUSES]),
        ),
      )
      .all(),
    db
      .select({
        id: schema.purchaseOrders.id,
        poNumber: schema.purchaseOrders.poNumber,
        status: schema.purchaseOrders.status,
        departmentId: schema.purchaseOrders.departmentId,
        totalPaise: schema.purchaseOrders.totalPaise,
        createdAt: schema.purchaseOrders.createdAt,
        itemName: schema.purchaseOrderItems.itemName,
        sku: schema.purchaseOrderItems.sku,
        quantity: schema.purchaseOrderItems.quantity,
      })
      .from(schema.purchaseOrders)
      .innerJoin(
        schema.purchaseOrderItems,
        eq(schema.purchaseOrderItems.poId, schema.purchaseOrders.id),
      )
      .where(
        and(
          eq(schema.purchaseOrders.orgId, orgId),
          inArray(schema.purchaseOrders.status, [...OPEN_PO_STATUSES]),
        ),
      )
      .all(),
    db
      .select({
        id: schema.inventoryItems.id,
        sku: schema.inventoryItems.sku,
        name: schema.inventoryItems.name,
        category: schema.inventoryItems.category,
        currentStock: schema.inventoryItems.currentStock,
        reorderPoint: schema.inventoryItems.reorderPoint,
        unit: schema.inventoryItems.unit,
        departmentId: schema.inventoryItems.departmentId,
        warehouseLocation: schema.inventoryItems.warehouseLocation,
        spareStockFlag: schema.inventoryItems.spareStockFlag,
      })
      .from(schema.inventoryItems)
      .where(eq(schema.inventoryItems.orgId, orgId))
      .all(),
  ]);

  const deptMap = new Map(deptRows.map((d) => [d.id, d.name]));

  return detectDuplicatesPure(queries, {
    activePrs: prRows.map((r) => ({ ...r, departmentName: deptMap.get(r.departmentId) })),
    openPos: poRows.map((r) => ({ ...r, departmentName: deptMap.get(r.departmentId) })),
    inventory: invRows.map((r) => ({
      ...r,
      departmentName: r.departmentId ? deptMap.get(r.departmentId) : undefined,
    })),
    requesterDepartmentId: opts?.requesterDepartmentId,
    excludePrId: opts?.excludePrId,
  });
}

export async function generateNextPrNumber(d1: D1Database, orgId: string): Promise<string> {
  const db = getDb(d1);
  const year = new Date().getUTCFullYear();
  const existing = await db
    .select({ prNumber: schema.purchaseRequests.prNumber })
    .from(schema.purchaseRequests)
    .where(eq(schema.purchaseRequests.orgId, orgId))
    .all();

  const prefix = `PR-${year}-`;
  let maxSeq = 0;
  for (const row of existing) {
    if (row.prNumber.startsWith(prefix)) {
      const n = Number.parseInt(row.prNumber.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

async function issueApprovalEmailToken(
  env: Env,
  params: {
    orgId: string;
    approvalStepId: string;
    approverId: string;
    approverEmail: string;
    approverName: string;
    prTitle: string;
    prNumber: string;
    amountPaise: number;
    requesterName: string;
    departmentName: string;
    prId: string;
  },
): Promise<{ expiresAt: string; emailSent: boolean; emailError?: string }> {
  const db = getDb(env.DB);
  const rawToken = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(
    Date.now() + EMAIL_APPROVAL_POLICY.EXPIRY_HOURS * 3_600_000,
  ).toISOString();

  await db.insert(schema.emailApprovalTokens).values({
    id: generateId('eat'),
    orgId: params.orgId,
    approvalStepId: params.approvalStepId,
    tokenHash,
    approverId: params.approverId,
    expiresAt,
    createdAt: nowIso(),
  });

  const baseUrl = (env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  const confirmUrl = `${baseUrl}/approve/${rawToken}`;

  const emailResult = await sendEmail(env, {
    to: params.approverEmail,
    toName: params.approverName,
    subject: `[Approval Required] ${params.prNumber}: ${params.prTitle}`,
    html: buildApprovalEmailHtml({
      title: `${params.prNumber} — ${params.prTitle}`,
      amountLabel: formatINR(params.amountPaise),
      requesterName: params.requesterName,
      department: params.departmentName,
      confirmUrl,
      expiresInHours: EMAIL_APPROVAL_POLICY.EXPIRY_HOURS,
    }),
    text: `Approval required for ${params.prNumber} (${params.prTitle}), ${formatINR(params.amountPaise)}. Review at: ${confirmUrl}`,
  });

  await createNotification(env.DB, {
    orgId: params.orgId,
    userId: params.approverId,
    type: NOTIFICATION_TYPES.APPROVAL_NEEDED,
    severity: 'warning',
    title: `Approval needed: ${params.prNumber}`,
    message: `${params.requesterName} requested ${formatINR(params.amountPaise)} for "${params.prTitle}" (${params.departmentName}).`,
    link: `/approvals`,
    entityType: 'purchase_request',
    entityId: params.prId,
    channels: emailResult.sent ? ['in_app', 'email'] : ['in_app'],
  });

  return {
    expiresAt,
    emailSent: emailResult.sent,
    ...(emailResult.sent ? {} : { emailError: emailResult.error ?? 'Failed to send approval email' }),
  };
}

export async function submitPurchaseRequest(
  env: Env,
  params: {
    orgId: string;
    prId: string;
    actorId: string;
    actorName: string;
    actorRole: Role;
    ipAddress?: string | null;
  },
) {
  const db = getDb(env.DB);
  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(
      and(eq(schema.purchaseRequests.id, params.prId), eq(schema.purchaseRequests.orgId, params.orgId)),
    )
    .get();

  if (!pr) {
    throw new HttpServiceError('NOT_FOUND', 'Purchase request not found', 404);
  }

  if (params.actorRole === 'vendor') {
    throw new HttpServiceError('FORBIDDEN', 'Vendors cannot submit purchase requests', 403);
  }
  if (
    pr.requesterId !== params.actorId &&
    !['admin', 'manager', 'finance'].includes(params.actorRole)
  ) {
    throw new HttpServiceError(
      'FORBIDDEN',
      'Only the requester or an admin/manager/finance member can submit this request',
      403,
    );
  }

  try {
    assertTransition('PR', PR_TRANSITIONS, pr.status as PrStatus, 'pending_approval');
  } catch (err) {
    throw new HttpServiceError(
      'INVALID_TRANSITION',
      err instanceof Error ? err.message : 'Cannot submit request from current status',
      409,
    );
  }

  const [items, rules, members, dept, requester] = await Promise.all([
    db
      .select()
      .from(schema.purchaseRequestItems)
      .where(eq(schema.purchaseRequestItems.prId, pr.id))
      .all(),
    db
      .select()
      .from(schema.approvalRules)
      .where(and(eq(schema.approvalRules.orgId, params.orgId), eq(schema.approvalRules.isActive, true)))
      .all(),
    db
      .select({
        userId: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        role: schema.orgMemberships.role,
        departmentId: schema.orgMemberships.departmentId,
        status: schema.orgMemberships.status,
      })
      .from(schema.orgMemberships)
      .innerJoin(schema.users, eq(schema.orgMemberships.userId, schema.users.id))
      .where(eq(schema.orgMemberships.orgId, params.orgId))
      .all(),
    db
      .select()
      .from(schema.departments)
      .where(and(eq(schema.departments.id, pr.departmentId), eq(schema.departments.orgId, params.orgId)))
      .get(),
    db.select().from(schema.users).where(eq(schema.users.id, pr.requesterId)).get(),
  ]);

  const duplicateWarning = await runDuplicateCheckForOrg(
    env.DB,
    params.orgId,
    items.map((it) => ({ itemName: it.itemName, sku: it.sku, category: it.category })),
    { requesterDepartmentId: pr.departmentId, excludePrId: pr.id },
  );

  const plans = matchApprovalRulesPure(rules, {
    amountPaise: pr.estimatedTotalPaise,
    departmentId: pr.departmentId,
    category: pr.category,
  });

  const ts = nowIso();
  const createdSteps: { id: string; stepOrder: number; approver: OrgMemberCandidate; role: Role }[] = [];
  const usedApproverIds = new Set<string>();

  for (let i = 0; i < plans.length; i++) {
    const plan = plans[i]!;
    let approver = pickApproverForPlan(
      plan,
      members.filter((m) => !usedApproverIds.has(m.userId)),
      pr.requesterId,
      pr.departmentId,
    );
    if (!approver) {
      // Allow reusing a previously chosen non-requester approver if org has limited members
      approver = pickApproverForPlan(plan, members, pr.requesterId, pr.departmentId);
    }
    if (!approver) {
      continue;
    }
    usedApproverIds.add(approver.userId);
    const stepId = generateId('aps');
    const stepOrder = i + 1;
    await db.insert(schema.approvalSteps).values({
      id: stepId,
      orgId: params.orgId,
      entityType: 'purchase_request',
      entityId: pr.id,
      stepOrder,
      approverId: approver.userId,
      approverRole: plan.approverRole,
      status: 'pending',
      channel: 'web',
      createdAt: ts,
    });
    createdSteps.push({ id: stepId, stepOrder, approver, role: plan.approverRole });
  }

  if (createdSteps.length === 0) {
    throw new HttpServiceError(
      'NO_ELIGIBLE_APPROVER',
      'No eligible non-requester approver found in this organization. Invite a manager, finance member, or admin.',
      422,
    );
  }

  const firstStep = createdSteps[0]!;

  await db
    .update(schema.purchaseRequests)
    .set({
      status: 'pending_approval',
      submittedAt: ts,
      updatedAt: ts,
      currentApproverId: firstStep.approver.userId,
      duplicateWarningJson: JSON.stringify(duplicateWarning),
    })
    .where(and(eq(schema.purchaseRequests.id, pr.id), eq(schema.purchaseRequests.orgId, params.orgId)));

  const emailInfo = await issueApprovalEmailToken(env, {
    orgId: params.orgId,
    approvalStepId: firstStep.id,
    approverId: firstStep.approver.userId,
    approverEmail: firstStep.approver.email,
    approverName: firstStep.approver.name,
    prTitle: pr.title,
    prNumber: pr.prNumber,
    amountPaise: pr.estimatedTotalPaise,
    requesterName: requester?.name ?? params.actorName,
    departmentName: dept?.name ?? 'General',
    prId: pr.id,
  });

  await logAudit(env.DB, {
    orgId: params.orgId,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    entityType: 'purchase_request',
    entityId: pr.id,
    action: AUDIT_ACTIONS.PR_SUBMITTED,
    fromStatus: pr.status,
    toStatus: 'pending_approval',
    summary: `Submitted ${pr.prNumber} for approval (${createdSteps.length} step${createdSteps.length > 1 ? 's' : ''})`,
    metadata: {
      totalPaise: pr.estimatedTotalPaise,
      firstApproverId: firstStep.approver.userId,
      emailSent: emailInfo.emailSent,
      duplicateCount: duplicateWarning.matchCount,
    },
    ipAddress: params.ipAddress,
  });

  return {
    status: 'pending_approval' as const,
    stepsCreated: createdSteps.length,
    currentApproverId: firstStep.approver.userId,
    currentApproverName: firstStep.approver.name,
    duplicateWarning,
    emailNotification: {
      sent: emailInfo.emailSent,
      expiresAt: emailInfo.expiresAt,
      ...(emailInfo.emailError ? { error: emailInfo.emailError } : {}),
    },
  };
}

export async function decidePurchaseRequestStep(
  env: Env,
  params: {
    orgId: string;
    prId: string;
    stepId?: string;
    actorId: string;
    actorName: string;
    actorRole: Role;
    decision: 'approved' | 'rejected';
    comment?: string;
    channel: 'web' | 'email' | 'telegram';
    ipAddress?: string | null;
  },
) {
  const db = getDb(env.DB);
  const pr = await db
    .select()
    .from(schema.purchaseRequests)
    .where(
      and(eq(schema.purchaseRequests.id, params.prId), eq(schema.purchaseRequests.orgId, params.orgId)),
    )
    .get();

  if (!pr) {
    throw new HttpServiceError('NOT_FOUND', 'Purchase request not found', 404);
  }

  if (params.actorRole === 'vendor') {
    throw new HttpServiceError('FORBIDDEN', 'Vendors cannot decide purchase requests', 403);
  }

  // STRICT ANTI-SELF-APPROVAL GUARD
  if (!canSelfApprove(pr.requesterId, params.actorId)) {
    throw new HttpServiceError(
      'SELF_APPROVAL_FORBIDDEN',
      'You cannot approve or reject your own purchase request',
      403,
    );
  }

  if (pr.status !== 'pending_approval') {
    throw new HttpServiceError(
      'INVALID_TRANSITION',
      `Purchase request is in "${pr.status}" status and cannot be decided`,
      409,
    );
  }

  const steps = await db
    .select()
    .from(schema.approvalSteps)
    .where(
      and(
        eq(schema.approvalSteps.orgId, params.orgId),
        eq(schema.approvalSteps.entityType, 'purchase_request'),
        eq(schema.approvalSteps.entityId, pr.id),
      ),
    )
    .orderBy(asc(schema.approvalSteps.stepOrder))
    .all();

  const pendingSteps = steps.filter((s) => s.status === 'pending');
  const activeStep = params.stepId
    ? pendingSteps.find((s) => s.id === params.stepId)
    : pendingSteps[0];

  if (!activeStep) {
    throw new HttpServiceError('NO_PENDING_STEP', 'No pending approval step found for this request', 409);
  }

  // Role check: must match step approverId, approverRole, or be admin (email channel already verified token owner)
  if (
    params.channel === 'web' &&
    params.actorRole !== 'admin' &&
    params.actorRole !== activeStep.approverRole &&
    params.actorId !== activeStep.approverId
  ) {
    throw new HttpServiceError(
      'FORBIDDEN',
      `This step requires role "${activeStep.approverRole}" or an admin`,
      403,
    );
  }

  const ts = nowIso();

  // Atomically claim this pending step to prevent double-approval & double budget commit
  const claimedStep = await db
    .update(schema.approvalSteps)
    .set({
      status: params.decision,
      decisionAt: ts,
      comment: params.comment ?? null,
      channel: params.channel,
      approverId: params.actorId,
    })
    .where(and(eq(schema.approvalSteps.id, activeStep.id), eq(schema.approvalSteps.status, 'pending')))
    .returning({ id: schema.approvalSteps.id })
    .get();

  if (!claimedStep) {
    throw new HttpServiceError(
      'STEP_ALREADY_DECIDED',
      'This approval step has already been decided',
      409,
    );
  }

  // Mark any unused email tokens for this step as consumed
  await db
    .update(schema.emailApprovalTokens)
    .set({
      usedAt: ts,
      decision: params.decision,
    })
    .where(
      and(
        eq(schema.emailApprovalTokens.approvalStepId, activeStep.id),
        isNull(schema.emailApprovalTokens.usedAt),
      ),
    );

  if (params.decision === 'rejected') {
    assertTransition('PR', PR_TRANSITIONS, pr.status as PrStatus, 'rejected');

    // Skip remaining pending steps
    const remainingIds = pendingSteps.filter((s) => s.id !== activeStep.id).map((s) => s.id);
    if (remainingIds.length > 0) {
      await db
        .update(schema.approvalSteps)
        .set({ status: 'skipped', decisionAt: ts })
        .where(inArray(schema.approvalSteps.id, remainingIds));
    }

    await db
      .update(schema.purchaseRequests)
      .set({
        status: 'rejected',
        rejectedAt: ts,
        rejectionReason: params.comment ?? 'Rejected by approver',
        currentApproverId: null,
        updatedAt: ts,
      })
      .where(and(eq(schema.purchaseRequests.id, pr.id), eq(schema.purchaseRequests.orgId, params.orgId)));

    await createNotification(env.DB, {
      orgId: params.orgId,
      userId: pr.requesterId,
      type: NOTIFICATION_TYPES.APPROVAL_DECISION,
      severity: 'error',
      title: `Request rejected: ${pr.prNumber}`,
      message: `${params.actorName} rejected "${pr.title}"${params.comment ? `: ${params.comment}` : '.'}`,
      link: '/requests',
      entityType: 'purchase_request',
      entityId: pr.id,
    });

    await logAudit(env.DB, {
      orgId: params.orgId,
      actorId: params.actorId,
      actorName: params.actorName,
      actorRole: params.actorRole,
      entityType: 'purchase_request',
      entityId: pr.id,
      action:
        params.channel === 'email'
          ? AUDIT_ACTIONS.EMAIL_APPROVAL_DECISION
          : AUDIT_ACTIONS.PR_REJECTED,
      fromStatus: pr.status,
      toStatus: 'rejected',
      summary: `Rejected ${pr.prNumber} via ${params.channel}`,
      metadata: {
        stepId: activeStep.id,
        decision: 'rejected',
        channel: params.channel,
        comment: params.comment ?? null,
      },
      ipAddress: params.ipAddress,
    });

    return {
      prId: pr.id,
      prNumber: pr.prNumber,
      stepStatus: 'rejected' as const,
      prStatus: 'rejected' as const,
      finalized: true,
    };
  }

  // Decision is 'approved': check if another pending step remains
  const nextStep = pendingSteps.find((s) => s.id !== activeStep.id && s.stepOrder > activeStep.stepOrder);
  if (nextStep) {
    await db
      .update(schema.purchaseRequests)
      .set({
        currentApproverId: nextStep.approverId,
        updatedAt: ts,
      })
      .where(and(eq(schema.purchaseRequests.id, pr.id), eq(schema.purchaseRequests.orgId, params.orgId)));

    const [nextApprover, requester, dept] = await Promise.all([
      db.select().from(schema.users).where(eq(schema.users.id, nextStep.approverId)).get(),
      db.select().from(schema.users).where(eq(schema.users.id, pr.requesterId)).get(),
      db.select().from(schema.departments).where(eq(schema.departments.id, pr.departmentId)).get(),
    ]);

    if (nextApprover) {
      await issueApprovalEmailToken(env, {
        orgId: params.orgId,
        approvalStepId: nextStep.id,
        approverId: nextApprover.id,
        approverEmail: nextApprover.email,
        approverName: nextApprover.name,
        prTitle: pr.title,
        prNumber: pr.prNumber,
        amountPaise: pr.estimatedTotalPaise,
        requesterName: requester?.name ?? 'Requester',
        departmentName: dept?.name ?? 'Department',
        prId: pr.id,
      });
    }

    await logAudit(env.DB, {
      orgId: params.orgId,
      actorId: params.actorId,
      actorName: params.actorName,
      actorRole: params.actorRole,
      entityType: 'purchase_request',
      entityId: pr.id,
      action:
        params.channel === 'email'
          ? AUDIT_ACTIONS.EMAIL_APPROVAL_DECISION
          : AUDIT_ACTIONS.PR_APPROVED,
      fromStatus: pr.status,
      toStatus: 'pending_approval',
      summary: `Approved step ${activeStep.stepOrder} of ${pr.prNumber} via ${params.channel}; forwarded to step ${nextStep.stepOrder}`,
      metadata: {
        stepId: activeStep.id,
        nextStepId: nextStep.id,
        decision: 'approved',
        channel: params.channel,
        comment: params.comment ?? null,
      },
      ipAddress: params.ipAddress,
    });

    return {
      prId: pr.id,
      prNumber: pr.prNumber,
      stepStatus: 'approved' as const,
      prStatus: 'pending_approval' as const,
      finalized: false,
      nextApproverId: nextStep.approverId,
    };
  }

  // Final approval: transition PR to approved & update department budget committedPaise
  assertTransition('PR', PR_TRANSITIONS, pr.status as PrStatus, 'approved');

  await db
    .update(schema.purchaseRequests)
    .set({
      status: 'approved',
      approvedAt: ts,
      currentApproverId: null,
      updatedAt: ts,
    })
    .where(and(eq(schema.purchaseRequests.id, pr.id), eq(schema.purchaseRequests.orgId, params.orgId)));

  // Update budget committedPaise for department (most recent matching budget period)
  const deptBudgets = await db
    .select()
    .from(schema.budgets)
    .where(
      and(
        eq(schema.budgets.orgId, params.orgId),
        eq(schema.budgets.departmentId, pr.departmentId),
      ),
    )
    .all();

  if (deptBudgets.length > 0) {
    deptBudgets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const budget = deptBudgets[0]!;
    const updatedBudget = await db
      .update(schema.budgets)
      .set({
        committedPaise: sql`${schema.budgets.committedPaise} + ${pr.estimatedTotalPaise}`,
        updatedAt: ts,
      })
      .where(and(eq(schema.budgets.id, budget.id), eq(schema.budgets.orgId, params.orgId)))
      .returning({ committedPaise: schema.budgets.committedPaise })
      .get();
    const newCommitted = updatedBudget?.committedPaise ?? budget.committedPaise + pr.estimatedTotalPaise;

    const util = computeBudgetUtilization({
      allocatedPaise: budget.allocatedPaise,
      committedPaise: newCommitted,
      spentPaise: budget.spentPaise,
      alertThresholdPct: budget.alertThresholdPct,
    });

    if (util.isAlert) {
      const financeUsers = await db
        .select({ userId: schema.orgMemberships.userId })
        .from(schema.orgMemberships)
        .where(
          and(
            eq(schema.orgMemberships.orgId, params.orgId),
            eq(schema.orgMemberships.status, 'active'),
            inArray(schema.orgMemberships.role, ['admin', 'finance']),
          ),
        )
        .all();

      for (const fu of financeUsers) {
        await createNotification(env.DB, {
          orgId: params.orgId,
          userId: fu.userId,
          type: NOTIFICATION_TYPES.BUDGET_ALERT,
          severity: util.isOverBudget ? 'error' : 'warning',
          title: `Budget threshold ${util.isOverBudget ? 'exceeded' : 'reached'} (${budget.periodKey})`,
          message: `Utilization reached ${util.utilizationPct}% after approving ${pr.prNumber} (${formatINR(pr.estimatedTotalPaise)}).`,
          link: '/budgets',
          entityType: 'budget',
          entityId: budget.id,
        });
      }
    }
  }

  await createNotification(env.DB, {
    orgId: params.orgId,
    userId: pr.requesterId,
    type: NOTIFICATION_TYPES.APPROVAL_DECISION,
    severity: 'success',
    title: `Request approved: ${pr.prNumber}`,
    message: `${params.actorName} gave final approval for "${pr.title}" (${formatINR(pr.estimatedTotalPaise)}).`,
    link: '/requests',
    entityType: 'purchase_request',
    entityId: pr.id,
  });

  await logAudit(env.DB, {
    orgId: params.orgId,
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    entityType: 'purchase_request',
    entityId: pr.id,
    action:
      params.channel === 'email'
        ? AUDIT_ACTIONS.EMAIL_APPROVAL_DECISION
        : AUDIT_ACTIONS.PR_APPROVED,
    fromStatus: pr.status,
    toStatus: 'approved',
    summary: `Approved ${pr.prNumber} (${formatINR(pr.estimatedTotalPaise)}) via ${params.channel}`,
    metadata: {
      stepId: activeStep.id,
      decision: 'approved',
      channel: params.channel,
      comment: params.comment ?? null,
      committedPaiseAdded: pr.estimatedTotalPaise,
    },
    ipAddress: params.ipAddress,
  });

  return {
    prId: pr.id,
    prNumber: pr.prNumber,
    stepStatus: 'approved' as const,
    prStatus: 'approved' as const,
    finalized: true,
  };
}

export class HttpServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 422,
  ) {
    super(message);
  }
}
