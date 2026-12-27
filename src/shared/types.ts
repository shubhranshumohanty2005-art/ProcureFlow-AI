import type { Role } from './constants.ts';

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta?: {
    total?: number;
    page?: number;
    pageSize?: number;
    hasMore?: boolean;
  };
}

export interface ApiError {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  currency: string;
  role: Role;
  departmentId: string | null;
  vendorId: string | null;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  canCreateOrg?: boolean;
  canManageAdmins?: boolean;
  telegramChatId: string | null;
  memberships: OrgSummary[];
  activeOrg: OrgSummary | null;
}

export interface ChartSeriesPoint {
  label: string;
  value: number;
  secondary?: number;
  tertiary?: number;
}

export interface SpendChatChart {
  type: 'bar' | 'line' | 'pie' | 'area';
  title: string;
  valueLabel: string;
  isCurrency?: boolean;
  data: ChartSeriesPoint[];
}

export interface DashboardSummary {
  totalSpendPaise: number;
  spendDeltaPct: number;
  openPrCount: number;
  pendingApprovalCount: number;
  openPoCount: number;
  flaggedInvoiceCount: number;
  readyToPayPaise: number;
  fraudAlertsOpen: number;
  budgetUtilizationPct: number;
  monthlySpend: { month: string; spendPaise: number; budgetPaise: number }[];
  spendByDepartment: { department: string; spendPaise: number; allocatedPaise: number }[];
  spendByCategory: { category: string; spendPaise: number }[];
  recentActivity: {
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    actorName: string;
    createdAt: string;
    summary: string;
  }[];
}
