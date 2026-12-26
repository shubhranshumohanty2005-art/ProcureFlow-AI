import type { LucideIcon } from 'lucide-react';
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
}

export const NAV_ITEMS: NavItem[] = [
  // Overview
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, group: 'Overview' },
  { label: 'Spend Chat', to: '/spend-chat', icon: MessageSquareText, group: 'Overview', badge: 'AI' },

  // Procure-to-Pay
  { label: 'Requests', to: '/requests', icon: FileText, group: 'Procure-to-Pay' },
  { label: 'Voice / Text Request', to: '/quick-request', icon: Mic, group: 'Procure-to-Pay', badge: 'AI' },
  { label: 'Approvals', to: '/approvals', icon: CheckSquare, group: 'Procure-to-Pay' },
  { label: 'Quotes & Compare', to: '/quotes', icon: Scale, group: 'Procure-to-Pay' },
  { label: 'Purchase Orders', to: '/purchase-orders', icon: ShoppingBag, group: 'Procure-to-Pay' },
  { label: 'Goods Receipts', to: '/receipts', icon: PackageCheck, group: 'Procure-to-Pay' },
  { label: 'Invoices', to: '/invoices', icon: Receipt, group: 'Procure-to-Pay' },

  // Vendors & Risk
  { label: 'Vendors', to: '/vendors', icon: Building2, group: 'Vendors & Risk' },
  { label: 'Vendor Portal', to: '/vendor-portal', icon: Store, group: 'Vendors & Risk' },
  { label: 'Contracts', to: '/contracts', icon: FileSignature, group: 'Vendors & Risk' },
  { label: 'Fraud & Alerts', to: '/fraud', icon: ShieldAlert, group: 'Vendors & Risk' },
  { label: 'Returns & Disputes', to: '/disputes', icon: RotateCcw, group: 'Vendors & Risk' },

  // Finance & Planning
  { label: 'Budgets & Rules', to: '/budgets', icon: Wallet, group: 'Finance & Planning' },
  { label: 'Forecasting', to: '/forecasting', icon: TrendingUp, group: 'Finance & Planning' },
  { label: 'What-If Simulator', to: '/simulator', icon: Sliders, group: 'Finance & Planning' },
  { label: 'Early Pay Discounts', to: '/early-pay', icon: BadgePercent, group: 'Finance & Planning' },
  { label: 'Cash Flow Calendar', to: '/cash-flow', icon: CalendarDays, group: 'Finance & Planning' },
  { label: 'Carbon Estimate', to: '/carbon', icon: Leaf, group: 'Finance & Planning' },

  // Operations & Admin
  { label: 'Inventory Reorder', to: '/inventory', icon: Boxes, group: 'Operations' },
  { label: 'Bottlenecks', to: '/analytics/bottlenecks', icon: BarChart3, group: 'Operations' },
  { label: 'Notifications & Bot', to: '/notifications', icon: Bell, group: 'Operations' },
  { label: 'Audit Log', to: '/audit', icon: History, group: 'Operations' },
  { label: 'Settings', to: '/settings', icon: Settings, group: 'Operations' },
];
