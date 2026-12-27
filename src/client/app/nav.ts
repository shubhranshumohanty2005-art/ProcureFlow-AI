import type { LucideIcon } from 'lucide-react';
import type { Role } from '@shared/constants.ts';
import {
  LayoutDashboard,
  FileText,
  CheckSquare,
  Wallet,
  Building2,
  Scale,
  ShoppingBag,
  FileSignature,
  PackageCheck,
  Boxes,
  Receipt,
  ShieldAlert,
  RotateCcw,
  MessageSquareText,
  TrendingUp,
  Sliders,
  BadgePercent,
  CalendarDays,
  Leaf,
  Bell,
  History,
  Settings,
  Mic,
  Store,
  BarChart3,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  group: string;
  badge?: string;
  roles?: Role[];
}

const INTERNAL_ROLES: Role[] = ['admin', 'manager', 'finance', 'warehouse', 'employee'];
const LEADERSHIP_ROLES: Role[] = ['admin', 'manager', 'finance'];
const OPS_ROLES: Role[] = ['admin', 'manager', 'finance', 'warehouse'];

export const NAV_ITEMS: NavItem[] = [
  // Overview
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, group: 'Overview', roles: INTERNAL_ROLES },
  { label: 'Spend Chat', to: '/spend-chat', icon: MessageSquareText, group: 'Overview', badge: 'AI', roles: LEADERSHIP_ROLES },

  // Procure-to-Pay
  { label: 'Requests', to: '/requests', icon: FileText, group: 'Procure-to-Pay', roles: INTERNAL_ROLES },
  { label: 'Voice / Text Request', to: '/quick-request', icon: Mic, group: 'Procure-to-Pay', badge: 'AI', roles: INTERNAL_ROLES },
  { label: 'Approvals', to: '/approvals', icon: CheckSquare, group: 'Procure-to-Pay', roles: LEADERSHIP_ROLES },
  { label: 'Quotes & Compare', to: '/quotes', icon: Scale, group: 'Procure-to-Pay', roles: INTERNAL_ROLES },
  { label: 'Purchase Orders', to: '/purchase-orders', icon: ShoppingBag, group: 'Procure-to-Pay', roles: INTERNAL_ROLES },
  { label: 'Goods Receipts', to: '/receipts', icon: PackageCheck, group: 'Procure-to-Pay', roles: OPS_ROLES },
  { label: 'Invoices', to: '/invoices', icon: Receipt, group: 'Procure-to-Pay', roles: [...OPS_ROLES, 'vendor'] },

  // Vendors & Risk
  { label: 'Vendors', to: '/vendors', icon: Building2, group: 'Vendors & Risk', roles: INTERNAL_ROLES },
  { label: 'Vendor Portal', to: '/vendor-portal', icon: Store, group: 'Vendors & Risk', roles: ['vendor', 'admin', 'manager', 'finance'] },
  { label: 'Contracts', to: '/contracts', icon: FileSignature, group: 'Vendors & Risk', roles: LEADERSHIP_ROLES },
  { label: 'Fraud & Alerts', to: '/fraud', icon: ShieldAlert, group: 'Vendors & Risk', roles: LEADERSHIP_ROLES },
  { label: 'Returns & Disputes', to: '/disputes', icon: RotateCcw, group: 'Vendors & Risk', roles: [...OPS_ROLES, 'vendor'] },

  // Finance & Planning
  { label: 'Budgets & Rules', to: '/budgets', icon: Wallet, group: 'Finance & Planning', roles: INTERNAL_ROLES },
  { label: 'Forecasting', to: '/forecasting', icon: TrendingUp, group: 'Finance & Planning', roles: LEADERSHIP_ROLES },
  { label: 'What-If Simulator', to: '/simulator', icon: Sliders, group: 'Finance & Planning', roles: INTERNAL_ROLES },
  { label: 'Early Pay Discounts', to: '/early-pay', icon: BadgePercent, group: 'Finance & Planning', roles: LEADERSHIP_ROLES },
  { label: 'Cash Flow Calendar', to: '/cash-flow', icon: CalendarDays, group: 'Finance & Planning', roles: LEADERSHIP_ROLES },
  { label: 'Carbon Estimate', to: '/carbon', icon: Leaf, group: 'Finance & Planning', roles: INTERNAL_ROLES },

  // Operations & Admin
  { label: 'Inventory Reorder', to: '/inventory', icon: Boxes, group: 'Operations', roles: OPS_ROLES },
  { label: 'Bottlenecks', to: '/analytics/bottlenecks', icon: BarChart3, group: 'Operations', roles: LEADERSHIP_ROLES },
  { label: 'Notifications & Bot', to: '/notifications', icon: Bell, group: 'Operations' },
  { label: 'Audit Log', to: '/audit', icon: History, group: 'Operations', roles: LEADERSHIP_ROLES },
  { label: 'Settings', to: '/settings', icon: Settings, group: 'Operations', roles: INTERNAL_ROLES },
];
