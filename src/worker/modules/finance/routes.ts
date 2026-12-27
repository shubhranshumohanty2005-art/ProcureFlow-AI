import { Hono } from 'hono';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  aiChatIntentSchema,
  spendChatInputSchema,
  updateEmissionFactorSchema,
  type SpendChatQueryKey,
} from '@shared/schemas.ts';
import { AUDIT_ACTIONS } from '@shared/events.ts';
import { formatINRCompact, paiseToRupees } from '@shared/money.ts';
import type { DashboardSummary, SpendChatChart } from '@shared/types.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { requireRoles, requireTenant } from '../../middleware/rbac.ts';
import { runStructuredAi, wrapUntrustedData } from '../../services/ai.ts';
import { logAudit } from '../../services/audit.ts';
import { invalidateOrgCache, withCache } from '../../services/redis-cache.ts';
import {
  buildCashFlowCalendar,
  buildMonthlySpendSeries,
  calculateWhatIfScenario,
  classifySpendChatIntentDeterministic,
  computeCarbonEstimate,
  computeDepartmentForecast,
  getQuarterWindow,
  isWhitelistedSpendChatKey,
  percentageChange,
  rankEarlyPayOpportunities,
  SPEND_CHAT_QUERY_LABELS,
  whatIfSimulatorSchema,
} from './service.ts';

export const financeRoutes = new Hono<AppEnv>();

const INTERNAL_ROLES = ['admin', 'finance', 'manager', 'employee', 'warehouse'] as const;
const FINANCE_VIEW_ROLES = ['admin', 'finance', 'manager'] as const;

financeRoutes.use('*', requireTenant);
// Explicitly block vendor role from ALL internal finance & analytics endpoints
financeRoutes.use('*', requireRoles(...INTERNAL_ROLES));
financeRoutes.use('*', async (c, next) => {
  await next();
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) &&
    c.res.status < 400 &&
    !c.req.path.includes('/spend-chat') &&
    !c.req.path.includes('/simulator/')
  ) {
    const tenant = c.get('tenant');
    if (tenant) {
      await invalidateOrgCache(c.env, tenant.orgId, ['dashboard', 'forecasting']);
    }
  }
});

// ============================================================
// Helper: Load common org data scoped strictly by orgId
// ============================================================

async function loadBudgetsWithDepts(db: ReturnType<typeof getDb>, orgId: string) {
  return db
    .select({
      budgetId: schema.budgets.id,
      departmentId: schema.budgets.departmentId,
      departmentName: schema.departments.name,
      departmentCode: schema.departments.code,
      fiscalYear: schema.budgets.fiscalYear,
      period: schema.budgets.period,
      periodKey: schema.budgets.periodKey,
      allocatedPaise: schema.budgets.allocatedPaise,
      committedPaise: schema.budgets.committedPaise,
      spentPaise: schema.budgets.spentPaise,
      alertThresholdPct: schema.budgets.alertThresholdPct,
    })
    .from(schema.budgets)
    .innerJoin(
      schema.departments,
      and(
        eq(schema.budgets.departmentId, schema.departments.id),
        eq(schema.departments.orgId, orgId),
      ),
    )
    .where(eq(schema.budgets.orgId, orgId))
    .all();
}

async function loadInvoicesWithVendors(db: ReturnType<typeof getDb>, orgId: string) {
  return db
    .select({
      id: schema.invoices.id,
      invoiceNumber: schema.invoices.invoiceNumber,
      vendorId: schema.invoices.vendorId,
      vendorName: schema.vendors.name,
      category: schema.vendors.category,
      departmentId: schema.invoices.departmentId,
      departmentName: schema.departments.name,
      status: schema.invoices.status,
      invoiceDate: schema.invoices.invoiceDate,
      dueDate: schema.invoices.dueDate,
      earlyPayDueDate: schema.invoices.earlyPayDueDate,
      earlyPayDiscountPaise: schema.invoices.earlyPayDiscountPaise,
      totalPaise: schema.invoices.totalPaise,
      paidAt: schema.invoices.paidAt,
      fraudScore: schema.invoices.fraudScore,
      matchStatus: schema.invoices.matchStatus,
      vendorPaymentTermsDays: schema.vendors.paymentTermsDays,
      vendorEarlyPayDiscountPct: schema.vendors.earlyPayDiscountPct,
      vendorEarlyPayDays: schema.vendors.earlyPayDays,
    })
    .from(schema.invoices)
    .innerJoin(
      schema.vendors,
      and(eq(schema.invoices.vendorId, schema.vendors.id), eq(schema.vendors.orgId, orgId)),
    )
    .innerJoin(
      schema.departments,
      and(
        eq(schema.invoices.departmentId, schema.departments.id),
        eq(schema.departments.orgId, orgId),
      ),
    )
    .where(eq(schema.invoices.orgId, orgId))
    .all();
}

function safeParseSpendChart(raw: string | null): SpendChatChart | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SpendChatChart;
  } catch {
    return null;
  }
}

// ============================================================
// 1. GET /dashboard
// ============================================================

financeRoutes.get('/dashboard', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const { value: summary, cached } = await withCache<DashboardSummary>(
    c.env,
    { orgId: tenant.orgId, role: tenant.role, resource: 'dashboard' },
    60,
    async () => {
      const canViewAuditLogs = (FINANCE_VIEW_ROLES as readonly string[]).includes(tenant.role);
      const [budgetRows, invRows, prRows, poRows, fraudRows, auditRows] = await Promise.all([
        loadBudgetsWithDepts(db, tenant.orgId),
        loadInvoicesWithVendors(db, tenant.orgId),
        db
          .select({ id: schema.purchaseRequests.id, status: schema.purchaseRequests.status })
          .from(schema.purchaseRequests)
          .where(eq(schema.purchaseRequests.orgId, tenant.orgId))
          .all(),
        db
          .select({ id: schema.purchaseOrders.id, status: schema.purchaseOrders.status })
          .from(schema.purchaseOrders)
          .where(eq(schema.purchaseOrders.orgId, tenant.orgId))
          .all(),
        db
          .select({ id: schema.fraudAlerts.id, status: schema.fraudAlerts.status })
          .from(schema.fraudAlerts)
          .where(eq(schema.fraudAlerts.orgId, tenant.orgId))
          .all(),
        canViewAuditLogs
          ? db
              .select({
                id: schema.auditLogs.id,
                action: schema.auditLogs.action,
                entityType: schema.auditLogs.entityType,
                entityId: schema.auditLogs.entityId,
                actorName: schema.auditLogs.actorName,
                createdAt: schema.auditLogs.createdAt,
                summary: schema.auditLogs.summary,
              })
              .from(schema.auditLogs)
              .where(eq(schema.auditLogs.orgId, tenant.orgId))
              .orderBy(desc(schema.auditLogs.createdAt))
              .limit(10)
              .all()
          : Promise.resolve([]),
      ]);

      const totalAllocated = budgetRows.reduce((s, b) => s + b.allocatedPaise, 0);
      const totalCommitted = budgetRows.reduce((s, b) => s + b.committedPaise, 0);
      const budgetSpent = budgetRows.reduce((s, b) => s + b.spentPaise, 0);
      const paidInvoiceTotal = invRows
        .filter((i) => i.status === 'paid')
        .reduce((s, i) => s + i.totalPaise, 0);

      const totalSpendPaise = budgetSpent > 0 ? budgetSpent : paidInvoiceTotal;
      const budgetUtilizationPct =
        totalAllocated > 0
          ? Number((((budgetSpent + totalCommitted) / totalAllocated) * 100).toFixed(1))
          : 0;

      const monthlySpend = buildMonthlySpendSeries(invRows, budgetRows);
      const currMonth = monthlySpend[monthlySpend.length - 1]?.spendPaise ?? 0;
      const prevMonth = monthlySpend[monthlySpend.length - 2]?.spendPaise ?? 0;
      const spendDeltaPct = percentageChange(currMonth, prevMonth);

      const openPrCount = prRows.filter(
        (p) => !['completed', 'cancelled', 'rejected'].includes(p.status),
      ).length;
      const pendingApprovalCount = prRows.filter((p) => p.status === 'pending_approval').length;
      const openPoCount = poRows.filter((p) => !['closed', 'cancelled'].includes(p.status)).length;
      const flaggedInvoiceCount = invRows.filter(
        (i) => i.status === 'flagged' || i.status === 'disputed',
      ).length;
      const readyToPayPaise = invRows
        .filter((i) => i.status === 'approved_to_pay' || i.status === 'scheduled')
        .reduce((s, i) => s + i.totalPaise, 0);
      const fraudAlertsOpen = fraudRows.filter((f) => f.status === 'open').length;

      const deptMap = new Map<string, { department: string; spendPaise: number; allocatedPaise: number }>();
      for (const b of budgetRows) {
        const cur = deptMap.get(b.departmentId) ?? {
          department: b.departmentName,
          spendPaise: 0,
          allocatedPaise: 0,
        };
        cur.spendPaise += b.spentPaise;
        cur.allocatedPaise += b.allocatedPaise;
        deptMap.set(b.departmentId, cur);
      }
      const spendByDepartment = Array.from(deptMap.values());

      const catMap = new Map<string, number>();
      for (const inv of invRows) {
        if (!['paid', 'approved_to_pay', 'scheduled', 'matched'].includes(inv.status)) continue;
        catMap.set(inv.category, (catMap.get(inv.category) ?? 0) + inv.totalPaise);
      }
      const spendByCategory = Array.from(catMap.entries())
        .map(([category, spendPaise]) => ({ category, spendPaise }))
        .sort((a, b) => b.spendPaise - a.spendPaise);

      return {
        totalSpendPaise,
        spendDeltaPct,
        openPrCount,
        pendingApprovalCount,
        openPoCount,
        flaggedInvoiceCount,
        readyToPayPaise,
        fraudAlertsOpen,
        budgetUtilizationPct,
        monthlySpend,
        spendByDepartment,
        spendByCategory,
        recentActivity: auditRows,
      };
    },
  );

  c.header('X-Cache', cached ? 'HIT' : 'MISS');
  return ok(c, summary);
});

// ============================================================
// 2. SPEND CHAT — PARAMETERIZED QUERIES ONLY (NO AI SQL!)
// ============================================================

async function executePredefinedSpendQuery(
  db: ReturnType<typeof getDb>,
  orgId: string,
  queryKey: SpendChatQueryKey,
): Promise<{ content: string; chart: SpendChatChart }> {
  // Defense-in-depth allowlist check
  if (!isWhitelistedSpendChatKey(queryKey)) {
    throw new Error('Blocked non-whitelisted spend query key');
  }

  switch (queryKey) {
    case 'spend_by_department': {
      const rows = await loadBudgetsWithDepts(db, orgId);
      const sorted = [...rows].sort((a, b) => b.spentPaise - a.spentPaise);
      const top = sorted[0];
      const total = sorted.reduce((s, r) => s + r.spentPaise, 0);
      return {
        content:
          top && total > 0
            ? `Total recorded department spend is ${formatINRCompact(total)}. ${top.departmentName} leads with ${formatINRCompact(top.spentPaise)} (${Math.round((top.spentPaise / Math.max(total, 1)) * 100)}% of total).`
            : 'No department spend has been recorded yet.',
        chart: {
          type: 'bar',
          title: 'Spend by Department (INR)',
          valueLabel: 'Spent',
          isCurrency: true,
          data:
            total > 0
              ? sorted.map((r) => ({
                  label: r.departmentName,
                  value: Math.round(paiseToRupees(r.spentPaise)),
                }))
              : [],
        },
      };
    }

    case 'spend_by_category': {
      const invRows = await loadInvoicesWithVendors(db, orgId);
      const catMap = new Map<string, number>();
      for (const inv of invRows) {
        if (!['paid', 'approved_to_pay', 'scheduled', 'matched'].includes(inv.status)) continue;
        catMap.set(inv.category, (catMap.get(inv.category) ?? 0) + inv.totalPaise);
      }
      const sorted = Array.from(catMap.entries())
        .map(([label, paise]) => ({ label, paise }))
        .sort((a, b) => b.paise - a.paise);
      const total = sorted.reduce((s, r) => s + r.paise, 0);
      const top = sorted[0];
      return {
        content:
          top && total > 0
            ? `Across ${sorted.length} active categories, approved & paid invoice spend totals ${formatINRCompact(total)}. ${top.label} is the largest category at ${formatINRCompact(top.paise)}.`
            : 'No categorized invoice spend found yet.',
        chart: {
          type: 'pie',
          title: 'Invoice Spend by Category (INR)',
          valueLabel: 'Spend',
          isCurrency: true,
          data:
            total > 0
              ? sorted.map((r) => ({
                  label: r.label,
                  value: Math.round(paiseToRupees(r.paise)),
                }))
              : [],
        },
      };
    }

    case 'spend_by_vendor': {
      const invRows = await loadInvoicesWithVendors(db, orgId);
      const vMap = new Map<string, number>();
      for (const inv of invRows) {
        if (['rejected'].includes(inv.status)) continue;
        vMap.set(inv.vendorName, (vMap.get(inv.vendorName) ?? 0) + inv.totalPaise);
      }
      const sorted = Array.from(vMap.entries())
        .map(([label, paise]) => ({ label, paise }))
        .sort((a, b) => b.paise - a.paise)
        .slice(0, 6);
      const total = sorted.reduce((s, r) => s + r.paise, 0);
      const top = sorted[0];
      return {
        content:
          top && total > 0
            ? `Your top vendor by billed volume is ${top.label} at ${formatINRCompact(top.paise)}. Showing the top ${sorted.length} suppliers.`
            : 'No vendor invoice spend found yet.',
        chart: {
          type: 'bar',
          title: 'Top Vendors by Invoice Spend (INR)',
          valueLabel: 'Spend',
          isCurrency: true,
          data:
            total > 0
              ? sorted.map((r) => ({
                  label: r.label.split(' ').slice(0, 2).join(' '),
                  value: Math.round(paiseToRupees(r.paise)),
                }))
              : [],
        },
      };
    }

    case 'monthly_spend_trend': {
      const [budgetRows, invRows] = await Promise.all([
        loadBudgetsWithDepts(db, orgId),
        loadInvoicesWithVendors(db, orgId),
      ]);
      const series = buildMonthlySpendSeries(invRows, budgetRows);
      const totalSixMonth = series.reduce((s, x) => s + x.spendPaise, 0);
      const latest = series[series.length - 1];
      const prev = series[series.length - 2];
      const delta = percentageChange(latest?.spendPaise ?? 0, prev?.spendPaise ?? 0);
      return {
        content:
          totalSixMonth > 0
            ? `6-month actual invoice spend averages ${formatINRCompact(Math.round(totalSixMonth / Math.max(series.length, 1)))}/month. Current month (${latest?.month ?? 'Now'}) is ${delta >= 0 ? `+${delta}%` : `${delta}%`} vs prior month against a ${formatINRCompact(latest?.budgetPaise ?? 0)} monthly budget.`
            : 'No invoice spend has been recorded in the last 6 months yet.',
        chart: {
          type: 'area',
          title: 'Monthly Spend vs Budget (INR)',
          valueLabel: 'Spend',
          isCurrency: true,
          data:
            totalSixMonth > 0 || series.some((m) => m.budgetPaise > 0)
              ? series.map((m) => ({
                  label: m.month,
                  value: Math.round(paiseToRupees(m.spendPaise)),
                  secondary: Math.round(paiseToRupees(m.budgetPaise)),
                }))
              : [],
        },
      };
    }

    case 'budget_vs_actual': {
      const rows = await loadBudgetsWithDepts(db, orgId);
      const window = getQuarterWindow();
      const forecasts = rows.map((r) => computeDepartmentForecast(r, window));
      const watchOrOver = forecasts.filter((f) => f.riskStatus !== 'on_track');
      return {
        content:
          forecasts.length > 0
            ? `${watchOrOver.length} of ${forecasts.length} departments are on watch or projected over budget for this quarter. Total allocated is ${formatINRCompact(forecasts.reduce((s, f) => s + f.allocatedPaise, 0))} vs ${formatINRCompact(forecasts.reduce((s, f) => s + f.totalCommittedAndSpentPaise, 0))} spent + committed.`
            : 'No department budgets found yet. Configure department budgets to track utilization.',
        chart: {
          type: 'bar',
          title: 'Budget Allocated vs Spent + Committed (INR)',
          valueLabel: 'Spent + Committed',
          isCurrency: true,
          data: forecasts.map((f) => ({
            label: f.departmentName,
            value: Math.round(paiseToRupees(f.totalCommittedAndSpentPaise)),
            secondary: Math.round(paiseToRupees(f.allocatedPaise)),
          })),
        },
      };
    }

    case 'flagged_invoices_summary': {
      const invRows = await loadInvoicesWithVendors(db, orgId);
      const flagged = invRows.filter(
        (i) =>
          i.status === 'flagged' ||
          i.status === 'disputed' ||
          (i.fraudScore >= 60 && i.status !== 'rejected'),
      );
      const totalRisk = flagged.reduce((s, i) => s + i.totalPaise, 0);
      return {
        content: flagged.length
          ? `${flagged.length} invoice(s) are currently flagged for review or dispute, holding ${formatINRCompact(totalRisk)} from payout until resolved.`
          : 'No invoices are currently flagged for fraud or mismatch.',
        chart: {
          type: 'bar',
          title: 'Flagged Invoices by Amount (INR)',
          valueLabel: 'Amount',
          isCurrency: true,
          data: flagged.map((i) => ({
            label: i.invoiceNumber,
            value: Math.round(paiseToRupees(i.totalPaise)),
            secondary: i.fraudScore,
          })),
        },
      };
    }

    case 'pending_approvals_summary': {
      const prs = await db
        .select({
          dept: schema.departments.name,
          totalPaise: schema.purchaseRequests.estimatedTotalPaise,
          status: schema.purchaseRequests.status,
        })
        .from(schema.purchaseRequests)
        .innerJoin(
          schema.departments,
          eq(schema.purchaseRequests.departmentId, schema.departments.id),
        )
        .where(
          and(
            eq(schema.purchaseRequests.orgId, orgId),
            eq(schema.purchaseRequests.status, 'pending_approval'),
          ),
        )
        .all();

      const deptMap = new Map<string, number>();
      for (const pr of prs) {
        deptMap.set(pr.dept, (deptMap.get(pr.dept) ?? 0) + pr.totalPaise);
      }
      const total = prs.reduce((s, p) => s + p.totalPaise, 0);
      return {
        content: prs.length
          ? `${prs.length} purchase request(s) worth ${formatINRCompact(total)} are awaiting approval.`
          : 'Great news — zero purchase requests are currently awaiting approval.',
        chart: {
          type: 'bar',
          title: 'Pending Approval Value by Department (INR)',
          valueLabel: 'Pending Value',
          isCurrency: true,
          data: Array.from(deptMap.entries()).map(([label, paise]) => ({
            label,
            value: Math.round(paiseToRupees(paise)),
          })),
        },
      };
    }

    case 'early_pay_opportunities': {
      const invRows = await loadInvoicesWithVendors(db, orgId);
      const ranked = rankEarlyPayOpportunities(
        invRows.map((i) => ({
          invoiceId: i.id,
          invoiceNumber: i.invoiceNumber,
          vendorId: i.vendorId,
          vendorName: i.vendorName,
          departmentName: i.departmentName,
          status: i.status,
          totalPaise: i.totalPaise,
          invoiceDate: i.invoiceDate,
          dueDate: i.dueDate,
          earlyPayDueDate: i.earlyPayDueDate,
          invoiceEarlyPayDiscountPaise: i.earlyPayDiscountPaise,
          vendorPaymentTermsDays: i.vendorPaymentTermsDays,
          vendorEarlyPayDiscountPct: i.vendorEarlyPayDiscountPct,
          vendorEarlyPayDays: i.vendorEarlyPayDays,
        })),
        12,
      );
      return {
        content: ranked.opportunities.length
          ? `${ranked.recommendedCount} invoice(s) beat a 12% APR hurdle, unlocking ${formatINRCompact(ranked.recommendedDiscountPaise)} in risk-free savings (avg ${ranked.avgImpliedApr}% implied APR).`
          : 'No eligible early-payment discounts are currently open.',
        chart: {
          type: 'bar',
          title: 'Early Payment Discount Savings (INR)',
          valueLabel: 'Discount',
          isCurrency: true,
          data: ranked.opportunities.slice(0, 6).map((o) => ({
            label: o.invoiceNumber,
            value: Math.round(paiseToRupees(o.discountPaise)),
            secondary: o.impliedApr,
          })),
        },
      };
    }

    case 'carbon_by_category': {
      const [invRows, factorRows] = await Promise.all([
        loadInvoicesWithVendors(db, orgId),
        db
          .select()
          .from(schema.emissionFactors)
          .where(eq(schema.emissionFactors.orgId, orgId))
          .all(),
      ]);
      const est = computeCarbonEstimate(
        invRows.map((i) => ({
          id: i.id,
          vendorId: i.vendorId,
          vendorName: i.vendorName,
          category: i.category,
          status: i.status,
          totalPaise: i.totalPaise,
        })),
        factorRows,
      );
      const top = est.byCategory[0];
      return {
        content:
          est.invoiceCount > 0
            ? `Rough spend-based estimate: ${est.totalTonnesCo2e} tCO2e (${est.totalKgCo2e} kg) across ${est.invoiceCount} approved/paid invoices.${top ? ` Highest category: ${top.category} (${top.kgCo2e} kg CO2e).` : ''} Note: proxy estimate only.`
            : 'No approved or paid invoices found yet to estimate carbon emissions. Proxy factors are ready once invoices are approved.',
        chart: {
          type: 'bar',
          title: 'Est. Emissions by Category (kg CO2e)',
          valueLabel: 'kg CO2e',
          isCurrency: false,
          data: est.byCategory.map((c) => ({
            label: c.category,
            value: c.kgCo2e,
          })),
        },
      };
    }
  }
}

financeRoutes.get('/spend-chat/history', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const db = getDb(c.env.DB);

  const rows = await db
    .select()
    .from(schema.spendChatMessages)
    .where(
      and(
        eq(schema.spendChatMessages.orgId, tenant.orgId),
        eq(schema.spendChatMessages.userId, user.id),
      ),
    )
    .orderBy(schema.spendChatMessages.createdAt)
    .limit(60)
    .all();

  const messages = rows.map((r) => ({
    id: r.id,
    role: r.role as 'user' | 'assistant',
    content: r.content,
    queryKey: r.queryKey,
    queryLabel:
      r.queryKey && isWhitelistedSpendChatKey(r.queryKey)
        ? SPEND_CHAT_QUERY_LABELS[r.queryKey]
        : null,
    chart: safeParseSpendChart(r.chartJson),
    createdAt: r.createdAt,
  }));

  return ok(c, messages);
});

financeRoutes.post('/spend-chat', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = spendChatInputSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Enter a valid spending question', 400, parsed.error.flatten());
  }

  const question = parsed.data.message;

  // Strictly classify intent into one of the whitelisted SPEND_CHAT_QUERY_KEYS.
  // Never ask AI to produce SQL!
  const aiResult = await runStructuredAi(c.env, {
    tier: 'fast',
    systemPrompt: [
      'You are an intent classifier for a procurement spend analytics chatbot.',
      'Choose the single best predefined queryKey from this exact list:',
      'spend_by_department, spend_by_category, spend_by_vendor, monthly_spend_trend, budget_vs_actual, flagged_invoices_summary, pending_approvals_summary, early_pay_opportunities, carbon_by_category.',
      'Return JSON: { "queryKey": "<one_of_list>", "explanation": "<short reason>" }.',
      'NEVER output SQL.',
    ].join('\n'),
    userPrompt: wrapUntrustedData('user_question', question),
    schema: aiChatIntentSchema,
    fallback: () => ({
      queryKey: classifySpendChatIntentDeterministic(question),
      explanation: 'Matched via deterministic keyword classifier.',
    }),
    maxTokens: 160,
  });

  const safeQueryKey: SpendChatQueryKey = isWhitelistedSpendChatKey(aiResult.data.queryKey)
    ? aiResult.data.queryKey
    : classifySpendChatIntentDeterministic(question);

  const db = getDb(c.env.DB);
  const result = await executePredefinedSpendQuery(db, tenant.orgId, safeQueryKey);

  const userMsgId = generateId('msg');
  const assistantMsgId = generateId('msg');
  const t1 = new Date().toISOString();
  const t2 = new Date(Date.now() + 5).toISOString();

  await db.insert(schema.spendChatMessages).values([
    {
      id: userMsgId,
      orgId: tenant.orgId,
      userId: user.id,
      role: 'user',
      content: question,
      queryKey: null,
      chartJson: null,
      createdAt: t1,
    },
    {
      id: assistantMsgId,
      orgId: tenant.orgId,
      userId: user.id,
      role: 'assistant',
      content: result.content,
      queryKey: safeQueryKey,
      chartJson: JSON.stringify(result.chart),
      createdAt: t2,
    },
  ]);

  return ok(c, {
    userMessage: {
      id: userMsgId,
      role: 'user' as const,
      content: question,
      queryKey: null,
      queryLabel: null,
      chart: null,
      createdAt: t1,
    },
    assistantMessage: {
      id: assistantMsgId,
      role: 'assistant' as const,
      content: result.content,
      queryKey: safeQueryKey,
      queryLabel: SPEND_CHAT_QUERY_LABELS[safeQueryKey],
      chart: result.chart,
      createdAt: t2,
    },
    usedAiClassifier: aiResult.usedAi,
    safetyMode: 'parameterized_query_only',
  });
});

financeRoutes.delete('/spend-chat/history', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const db = getDb(c.env.DB);

  await db
    .delete(schema.spendChatMessages)
    .where(
      and(
        eq(schema.spendChatMessages.orgId, tenant.orgId),
        eq(schema.spendChatMessages.userId, user.id),
      ),
    );

  return ok(c, { cleared: true });
});

// ============================================================
// 3. GET /forecasting
// ============================================================

financeRoutes.get('/forecasting', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const { value: payload, cached } = await withCache(
    c.env,
    { orgId: tenant.orgId, role: tenant.role, resource: 'forecasting' },
    90,
    async () => {
      const rows = await loadBudgetsWithDepts(db, tenant.orgId);
      const window = getQuarterWindow();

      const departments = rows
        .map((r) => computeDepartmentForecast(r, window))
        .sort((a, b) => b.utilizationPct - a.utilizationPct);

      const totals = departments.reduce(
        (acc, d) => ({
          allocatedPaise: acc.allocatedPaise + d.allocatedPaise,
          committedPaise: acc.committedPaise + d.committedPaise,
          spentPaise: acc.spentPaise + d.spentPaise,
          projectedEndOfQuarterPaise: acc.projectedEndOfQuarterPaise + d.projectedEndOfQuarterPaise,
          variancePaise: acc.variancePaise + d.variancePaise,
          overBudgetCount: acc.overBudgetCount + (d.riskStatus === 'over_budget' ? 1 : 0),
          watchCount: acc.watchCount + (d.riskStatus === 'watch' ? 1 : 0),
        }),
        {
          allocatedPaise: 0,
          committedPaise: 0,
          spentPaise: 0,
          projectedEndOfQuarterPaise: 0,
          variancePaise: 0,
          overBudgetCount: 0,
          watchCount: 0,
        },
      );

      return { periodWindow: window, totals, departments };
    },
  );

  c.header('X-Cache', cached ? 'HIT' : 'MISS');
  return ok(c, payload);
});

// ============================================================
// 4. POST /simulator/what-if
// ============================================================

financeRoutes.post('/simulator/what-if', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = whatIfSimulatorSchema.safeParse(body);
  if (!parsed.success) {
    return fail(
      c,
      'VALIDATION_ERROR',
      'Invalid simulator parameters',
      400,
      parsed.error.flatten(),
    );
  }

  const result = calculateWhatIfScenario(parsed.data);
  return ok(c, result);
});

// ============================================================
// 5. GET /early-pay
// ============================================================

financeRoutes.get('/early-pay', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const rawHurdle = Number(c.req.query('hurdleRatePct') ?? 12);
  const hurdleRatePct = Number.isFinite(rawHurdle)
    ? Math.min(Math.max(rawHurdle, 0), 60)
    : 12;

  const db = getDb(c.env.DB);
  const invRows = await loadInvoicesWithVendors(db, tenant.orgId);

  const result = rankEarlyPayOpportunities(
    invRows.map((i) => ({
      invoiceId: i.id,
      invoiceNumber: i.invoiceNumber,
      vendorId: i.vendorId,
      vendorName: i.vendorName,
      departmentName: i.departmentName,
      status: i.status,
      totalPaise: i.totalPaise,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate,
      earlyPayDueDate: i.earlyPayDueDate,
      invoiceEarlyPayDiscountPaise: i.earlyPayDiscountPaise,
      vendorPaymentTermsDays: i.vendorPaymentTermsDays,
      vendorEarlyPayDiscountPct: i.vendorEarlyPayDiscountPct,
      vendorEarlyPayDays: i.vendorEarlyPayDays,
    })),
    hurdleRatePct,
  );

  return ok(c, result);
});

// ============================================================
// 6. GET /cash-flow
// ============================================================

financeRoutes.get('/cash-flow', requireRoles(...FINANCE_VIEW_ROLES), async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const [invRows, contractRows] = await Promise.all([
    loadInvoicesWithVendors(db, tenant.orgId),
    db
      .select({
        id: schema.contracts.id,
        contractNumber: schema.contracts.contractNumber,
        title: schema.contracts.title,
        vendorName: schema.vendors.name,
        endDate: schema.contracts.endDate,
        valuePaise: schema.contracts.valuePaise,
        status: schema.contracts.status,
      })
      .from(schema.contracts)
      .innerJoin(
        schema.vendors,
        and(eq(schema.contracts.vendorId, schema.vendors.id), eq(schema.vendors.orgId, tenant.orgId)),
      )
      .where(eq(schema.contracts.orgId, tenant.orgId))
      .all(),
  ]);

  const calendar = buildCashFlowCalendar({
    invoices: invRows.map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      vendorName: i.vendorName,
      status: i.status,
      totalPaise: i.totalPaise,
      dueDate: i.dueDate,
      earlyPayDueDate: i.earlyPayDueDate,
      earlyPayDiscountPaise: i.earlyPayDiscountPaise,
      paidAt: i.paidAt,
    })),
    contracts: contractRows,
  });

  return ok(c, calendar);
});

// ============================================================
// 7. CARBON ESTIMATE (ROUGH SPEND-BASED PROXY)
// ============================================================

financeRoutes.get('/carbon', async (c) => {
  const tenant = c.get('tenant')!;
  const db = getDb(c.env.DB);

  const [invRows, factorRows, vendorRows] = await Promise.all([
    loadInvoicesWithVendors(db, tenant.orgId),
    db
      .select()
      .from(schema.emissionFactors)
      .where(eq(schema.emissionFactors.orgId, tenant.orgId))
      .orderBy(schema.emissionFactors.category)
      .all(),
    db
      .select({ id: schema.vendors.id, name: schema.vendors.name })
      .from(schema.vendors)
      .where(eq(schema.vendors.orgId, tenant.orgId))
      .all(),
  ]);

  const vendorNameMap = new Map(vendorRows.map((v) => [v.id, v.name]));

  const estimate = computeCarbonEstimate(
    invRows.map((i) => ({
      id: i.id,
      vendorId: i.vendorId,
      vendorName: i.vendorName,
      category: i.category,
      status: i.status,
      totalPaise: i.totalPaise,
    })),
    factorRows.map((f) => ({
      ...f,
      vendorName: f.vendorId ? (vendorNameMap.get(f.vendorId) ?? null) : null,
    })),
  );

  return ok(c, estimate);
});

financeRoutes.put('/carbon/factors', requireRoles('admin', 'finance'), async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = updateEmissionFactorSchema.safeParse(body);
  if (!parsed.success) {
    return fail(c, 'VALIDATION_ERROR', 'Invalid emission factor', 400, parsed.error.flatten());
  }

  const db = getDb(c.env.DB);
  const vendorId = parsed.data.vendorId ?? null;

  // Enforce org scoping when overriding a vendor-specific emission factor
  if (vendorId) {
    const vendor = await db
      .select({ id: schema.vendors.id })
      .from(schema.vendors)
      .where(and(eq(schema.vendors.id, vendorId), eq(schema.vendors.orgId, tenant.orgId)))
      .get();
    if (!vendor) {
      return fail(c, 'NOT_FOUND', 'Vendor not found in this organization', 404);
    }
  }

  const whereClause = vendorId
    ? and(
        eq(schema.emissionFactors.orgId, tenant.orgId),
        eq(schema.emissionFactors.category, parsed.data.category),
        eq(schema.emissionFactors.vendorId, vendorId),
      )
    : and(
        eq(schema.emissionFactors.orgId, tenant.orgId),
        eq(schema.emissionFactors.category, parsed.data.category),
        isNull(schema.emissionFactors.vendorId),
      );

  const existing = await db.select().from(schema.emissionFactors).where(whereClause).get();
  const updatedAt = nowIso();
  const note = parsed.data.sourceNote ?? 'Custom org factor (user-defined proxy)';

  let factorId: string;
  if (existing) {
    factorId = existing.id;
    await db
      .update(schema.emissionFactors)
      .set({
        factorKgCo2PerInr: parsed.data.factorKgCo2PerInr,
        sourceNote: note,
        isCustom: true,
        updatedBy: user.id,
        updatedAt,
      })
      .where(
        and(
          eq(schema.emissionFactors.id, existing.id),
          eq(schema.emissionFactors.orgId, tenant.orgId),
        ),
      );
  } else {
    factorId = generateId('ef');
    await db.insert(schema.emissionFactors).values({
      id: factorId,
      orgId: tenant.orgId,
      category: parsed.data.category,
      vendorId,
      factorKgCo2PerInr: parsed.data.factorKgCo2PerInr,
      unit: 'kg CO2e / INR',
      sourceNote: note,
      isCustom: true,
      updatedBy: user.id,
      updatedAt,
    });
  }

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'emission_factor',
    entityId: factorId,
    action: AUDIT_ACTIONS.EMISSION_FACTOR_UPDATED,
    summary: `Updated emission factor for ${parsed.data.category} to ${parsed.data.factorKgCo2PerInr} kg CO2e/INR`,
    metadata: {
      category: parsed.data.category,
      vendorId,
      factorKgCo2PerInr: parsed.data.factorKgCo2PerInr,
    },
  });

  return ok(c, {
    id: factorId,
    category: parsed.data.category,
    vendorId,
    factorKgCo2PerInr: parsed.data.factorKgCo2PerInr,
    unit: 'kg CO2e / INR',
    sourceNote: note,
    isCustom: true,
    updatedAt,
  });
});
