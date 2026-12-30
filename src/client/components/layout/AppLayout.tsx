import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  Bell,
  Building2,
  ChevronDown,
  History,
  LogOut,
  MessageSquareText,
  Mic,
  Moon,
  MoreHorizontal,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import { ROLE_LABELS, type Role } from '@shared/constants.ts';
import { api } from '@/lib/api';
import { NAV_ITEMS, type NavItem } from '@/app/nav';
import { useAuth } from '@/app/AuthProvider';
import { useTheme } from '@/app/ThemeProvider';
import {
  CorbelPillTabs,
  type CorbelPillItem,
} from '@/components/corbel/CorbelPillTabs';

const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const BACK: [number, number, number, number] = [0.22, 1, 0.36, 1];

interface TopTabGroup {
  id: string;
  label: string;
  defaultTo: string;
  paths: string[];
}

const TOP_TAB_GROUPS: TopTabGroup[] = [
  { id: 'dashboard', label: 'Dashboard', defaultTo: '/dashboard', paths: ['/dashboard'] },
  {
    id: 'requests',
    label: 'Requests',
    defaultTo: '/requests',
    paths: ['/requests', '/quick-request', '/approvals'],
  },
  {
    id: 'orders',
    label: 'Orders',
    defaultTo: '/purchase-orders',
    paths: ['/quotes', '/purchase-orders', '/receipts', '/inventory'],
  },
  {
    id: 'invoices',
    label: 'Invoices',
    defaultTo: '/invoices',
    paths: ['/invoices', '/early-pay', '/cash-flow'],
  },
  {
    id: 'vendors',
    label: 'Vendors',
    defaultTo: '/vendors',
    paths: ['/vendors', '/vendor-portal', '/contracts', '/fraud', '/disputes'],
  },
  {
    id: 'finance',
    label: 'Finance',
    defaultTo: '/budgets',
    paths: ['/budgets', '/forecasting', '/simulator', '/carbon', '/analytics/bottlenecks'],
  },
];

function initialsOf(name?: string | null): string {
  if (!name) return 'PF';
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [query]);
  return matches;
}

function matchesPath(pathname: string, target: string): boolean {
  return pathname === target || (target !== '/dashboard' && pathname.startsWith(`${target}/`));
}

function canAccess(item: NavItem, role?: Role): boolean {
  return !item.roles || (Boolean(role) && item.roles.includes(role!));
}

function shortSubLabel(label: string): string {
  return label
    .replace('Voice / Text Request', 'Voice / Text')
    .replace('Quotes & Compare', 'Quotes')
    .replace('Purchase Orders', 'Orders')
    .replace('Goods Receipts', 'Receipts')
    .replace('Inventory Reorder', 'Inventory')
    .replace('Early Pay Discounts', 'Early Pay')
    .replace('Cash Flow Calendar', 'Cash Flow')
    .replace('Budgets & Rules', 'Budgets')
    .replace('What-If Simulator', 'Simulator')
    .replace('Carbon Estimate', 'Carbon')
    .replace('Returns & Disputes', 'Disputes')
    .replace('Fraud & Alerts', 'Fraud')
    .replace('Vendor Portal', 'Portal');
}

export function AppLayout() {
  const { user, logout, switchOrg } = useAuth();
  const { theme, palette, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const reduce = useReducedMotion();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [moreMenu, setMoreMenu] = useState(false);
  const [moreSheet, setMoreSheet] = useState(false);
  const [hideStorageWarn, setHideStorageWarn] = useState(false);

  const tabsWrapRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const sheetBtnRef = useRef<HTMLButtonElement>(null);
  const wideTabs = useMedia('(min-width: 1440px)');

  const activeRole = user?.activeOrg?.role;

  const healthQ = useQuery({
    queryKey: ['system-health'],
    queryFn: () =>
      api.get<{ ephemeralStorage?: boolean; storageBackend?: string; emailConfigured?: boolean }>(
        '/health',
      ),
    staleTime: 300_000,
    retry: false,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setMoreMenu(false);
        setMoreSheet(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!moreMenu) return undefined;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!moreMenuRef.current?.contains(target) && !tabsWrapRef.current?.contains(target)) {
        setMoreMenu(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [moreMenu]);

  useEffect(() => {
    if (wideTabs) setMoreMenu(false);
  }, [wideTabs]);

  const allowedNav = useMemo(
    () => NAV_ITEMS.filter((item) => canAccess(item, activeRole)),
    [activeRole],
  );

  const navByPath = useMemo(() => {
    const map = new Map<string, NavItem>();
    for (const item of allowedNav) map.set(item.to, item);
    return map;
  }, [allowedNav]);

  const groups = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of allowedNav) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [allowedNav]);

  const visibleTopGroups = useMemo(
    () =>
      TOP_TAB_GROUPS.map((g) => ({
        ...g,
        allowedPaths: g.paths.filter((p) => navByPath.has(p)),
      })).filter((g) => g.allowedPaths.length > 0),
    [navByPath],
  );

  const activeTopGroup = useMemo(
    () =>
      visibleTopGroups.find((g) =>
        g.allowedPaths.some((p) => matchesPath(location.pathname, p)),
      ) ?? null,
    [visibleTopGroups, location.pathname],
  );

  const shownTabs = wideTabs ? visibleTopGroups : visibleTopGroups.slice(0, 4);
  const overflowTabs = wideTabs ? [] : visibleTopGroups.slice(4);
  const currentInMore = Boolean(
    activeTopGroup && overflowTabs.some((g) => g.id === activeTopGroup.id),
  );
  const activeTabValue = currentInMore ? 'more' : (activeTopGroup?.id ?? null);

  const tabItems: CorbelPillItem<string>[] = useMemo(
    () => [
      ...shownTabs.map((g) => ({ id: g.id, label: g.label })),
      {
        id: 'more',
        label: 'More',
        current: false,
        trail: (
          <ChevronDown
            size={14}
            strokeWidth={2.4}
            aria-hidden="true"
            className={`-ml-0.5 transition-transform ${moreMenu ? 'rotate-180' : ''}`}
          />
        ),
        attrs: {
          'aria-expanded': moreMenu,
          'aria-controls': moreMenu ? 'cb-more-menu' : undefined,
        },
      },
    ],
    [shownTabs, moreMenu],
  );

  const subItems: CorbelPillItem<string>[] = useMemo(() => {
    if (!activeTopGroup || activeTopGroup.allowedPaths.length <= 1) return [];
    return activeTopGroup.allowedPaths
      .map((p) => navByPath.get(p))
      .filter((x): x is NavItem => Boolean(x))
      .map((item) => ({ id: item.to, label: shortSubLabel(item.label) }));
  }, [activeTopGroup, navByPath]);

  const activeSubPath = useMemo(() => {
    const found = subItems.find((s) => matchesPath(location.pathname, s.id));
    return found?.id ?? null;
  }, [subItems, location.pathname]);

  const go = useCallback(
    (to: string) => {
      setMoreMenu(false);
      setMoreSheet(false);
      navigate(to);
    },
    [navigate],
  );

  const handleToggleTheme = (btn?: HTMLElement | null) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };
    if (!doc.startViewTransition || reduce || !btn) {
      toggleTheme();
      return;
    }
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const end = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    doc
      .startViewTransition(() => toggleTheme())
      .ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
          {
            duration: 560,
            easing: 'cubic-bezier(.65,0,.35,1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {
        // View transition is progressive enhancement
      });
  };

  const dockTools: {
    id: string;
    label: string;
    icon: LucideIcon;
    to?: string;
    className?: string;
    onClick?: (el: HTMLButtonElement) => void;
    active?: boolean;
  }[] = [
    ...(navByPath.has('/spend-chat')
      ? [{ id: 'spend-chat', label: 'Spend Chat AI', icon: MessageSquareText, to: '/spend-chat', className: 'max-lg:hidden' }]
      : []),
    ...(navByPath.has('/quick-request')
      ? [{ id: 'quick-request', label: 'Voice / Text Request', icon: Mic, to: '/quick-request', className: 'max-lg:hidden' }]
      : []),
    ...(navByPath.has('/audit')
      ? [{ id: 'audit', label: 'Audit Log', icon: History, to: '/audit', className: 'max-lg:hidden' }]
      : []),
    ...(navByPath.has('/settings')
      ? [{ id: 'settings', label: 'Settings', icon: Settings, to: '/settings', className: 'max-lg:hidden' }]
      : []),
  ];

  const moreMenuExtraGroups = useMemo(() => {
    const shownDefaultPaths = new Set(shownTabs.map((g) => g.defaultTo));
    const map = new Map<string, NavItem[]>();
    for (const item of allowedNav) {
      if (shownDefaultPaths.has(item.to)) continue;
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [allowedNav, shownTabs]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-workspace="app"
        data-theme={theme}
        data-palette={palette}
        className="cb relative isolate flex h-[100dvh] w-full min-w-0 flex-col overflow-hidden bg-[var(--cb-bg)] text-[var(--cb-text)]"
      >
        {/* Corbel soft drifting mesh background (no live video / canvas) */}
        <div className="cb-mesh pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>

        {/* Floating Corbel dock: left vertical pill on lg+, bottom horizontal bar below */}
        <div className="fixed inset-x-0 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 flex justify-center lg:inset-x-auto lg:bottom-0 lg:left-5 lg:top-0 lg:items-center">
          <motion.nav
            aria-label="Workspace tools"
            className="relative flex gap-1 rounded-full bg-[var(--cb-dock)] p-1.5 text-[var(--cb-on-dock)] shadow-[0_20px_40px_-18px_rgba(10,20,30,.5)] lg:flex-col lg:p-2 dark:shadow-[inset_0_0_0_1px_var(--cb-line),0_20px_40px_-18px_rgba(0,0,0,.6)] dark:backdrop-blur-[18px]"
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, ease: EXPO }}
          >
            {/* Mobile primary shortcuts */}
            {navByPath.has('/dashboard') && (
              <button
                type="button"
                onClick={() => go('/dashboard')}
                aria-current={matchesPath(location.pathname, '/dashboard') ? 'page' : undefined}
                aria-label="Dashboard"
                className="cb-dock-btn lg:hidden"
              >
                <Sparkles size={17} aria-hidden="true" />
              </button>
            )}
            {navByPath.has('/purchase-orders') && (
              <button
                type="button"
                onClick={() => go('/purchase-orders')}
                aria-current={matchesPath(location.pathname, '/purchase-orders') ? 'page' : undefined}
                aria-label="Purchase Orders"
                className="cb-dock-btn lg:hidden"
              >
                <ShoppingBag size={17} aria-hidden="true" />
              </button>
            )}
            <span className="mx-1 my-2.5 w-px bg-white/15 lg:hidden" aria-hidden="true" />

            {dockTools.map((tool) => {
              const Icon = tool.icon;
              const isActive = tool.to ? matchesPath(location.pathname, tool.to) : Boolean(tool.active);
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={(e) => (tool.to ? go(tool.to) : tool.onClick?.(e.currentTarget))}
                  aria-label={tool.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`cb-dock-btn ${tool.className ?? ''}`}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span className="cb-tipr">{tool.label}</span>
                </button>
              );
            })}

            <button
              ref={sheetBtnRef}
              type="button"
              onClick={() => {
                setMoreMenu(false);
                setMoreSheet((v) => !v);
              }}
              aria-label="More pages"
              aria-expanded={moreSheet}
              aria-haspopup="dialog"
              className="cb-dock-btn"
            >
              <MoreHorizontal size={18} aria-hidden="true" />
              <span className="cb-tipr">All pages</span>
            </button>

            <span
              className="mx-1 my-2.5 w-px bg-white/15 lg:mx-2.5 lg:my-1 lg:h-px lg:w-auto"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={() => go('/notifications')}
              aria-label="Notifications"
              aria-current={matchesPath(location.pathname, '/notifications') ? 'page' : undefined}
              className="cb-dock-btn"
            >
              <Bell size={18} aria-hidden="true" />
              <span className="cb-tipr">Notifications</span>
            </button>

            <button
              type="button"
              onClick={(e) => handleToggleTheme(e.currentTarget)}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="cb-dock-btn"
            >
              {theme === 'dark' ? (
                <Sun size={18} aria-hidden="true" />
              ) : (
                <Moon size={18} aria-hidden="true" />
              )}
              <span className="cb-tipr">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
            </button>

            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/login'))}
              aria-label="Sign out"
              className="cb-dock-btn max-lg:hidden"
            >
              <LogOut size={17} aria-hidden="true" />
              <span className="cb-tipr">Sign out</span>
            </button>
          </motion.nav>
        </div>

        {/* Corbel Top Bar */}
        <header className="relative z-30 mx-auto grid w-full max-w-[100rem] shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 pb-3 pt-4 sm:px-6 lg:grid-cols-[auto_1fr_auto] lg:gap-5 lg:pb-4 lg:pl-[96px] lg:pr-7 lg:pt-5">
          {/* Brand */}
          <button
            type="button"
            onClick={() => go('/dashboard')}
            className="inline-flex min-w-0 cursor-pointer items-center gap-2.5 rounded-[14px] text-left"
            aria-label="ProcureFlow AI dashboard"
          >
            <span className="grid h-10 w-10 flex-none place-items-center rounded-[13px] bg-[var(--cb-pill)] text-[var(--cb-on-pill)]">
              <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="grid min-w-0 leading-[1.2]">
              <b className="truncate text-[16px] font-bold tracking-[-0.02em] text-[var(--cb-text)] max-md:text-[15px]">
                ProcureFlow AI
              </b>
              <small className="cb-muted truncate text-[11.5px] max-xl:hidden">
                {user?.activeOrg?.name ?? 'Workspace'}
              </small>
            </span>
          </button>

          {/* Center PillTabs */}
          <div ref={tabsWrapRef} className="relative hidden min-w-0 justify-self-center lg:block">
            <CorbelPillTabs<string>
              variant="ink"
              label="Primary navigation"
              value={activeTabValue}
              items={tabItems}
              onSelect={(id) => {
                if (id === 'more') {
                  setMoreMenu((v) => !v);
                  return;
                }
                const target = visibleTopGroups.find((g) => g.id === id);
                if (target) {
                  const dest = target.allowedPaths.includes(target.defaultTo)
                    ? target.defaultTo
                    : target.allowedPaths[0];
                  if (dest) go(dest);
                }
              }}
            />

            <AnimatePresence>
              {moreMenu && (
                <motion.div
                  ref={moreMenuRef}
                  id="cb-more-menu"
                  className="cb-float absolute right-0 top-[calc(100%+10px)] z-50 max-h-[72vh] w-[min(460px,calc(100vw-32px))] overflow-y-auto rounded-[22px] p-3"
                  initial={{ opacity: 0, y: -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.25, ease: BACK }}
                  style={{ transformOrigin: 'top right' }}
                >
                  {overflowTabs.length > 0 && (
                    <div className="mb-2.5 border-b border-[var(--cb-line)] pb-2.5">
                      <p className="cb-faint px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em]">
                        Sections
                      </p>
                      <div className="grid grid-cols-2 gap-1">
                        {overflowTabs.map((g) => {
                          const dest = g.allowedPaths.includes(g.defaultTo)
                            ? g.defaultTo
                            : g.allowedPaths[0];
                          if (!dest) return null;
                          const active = activeTopGroup?.id === g.id;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => go(dest)}
                              className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[11px] px-3 text-left text-[12.5px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]'
                                  : 'text-[var(--cb-text)] hover:bg-[var(--cb-well)]'
                              }`}
                            >
                              {g.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {moreMenuExtraGroups.map(([group, items]) => (
                      <div key={group} className="space-y-0.5">
                        <p className="cb-faint px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em]">
                          {group}
                        </p>
                        {items.map((item) => {
                          const Icon = item.icon;
                          const active = matchesPath(location.pathname, item.to);
                          return (
                            <button
                              key={item.to}
                              type="button"
                              onClick={() => go(item.to)}
                              className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[11px] px-2.5 text-left text-[12.5px] font-semibold transition-colors ${
                                active
                                  ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]'
                                  : 'text-[var(--cb-text)] hover:bg-[var(--cb-well)]'
                              }`}
                            >
                              <Icon size={15} aria-hidden="true" className={active ? '' : 'cb-muted'} />
                              <span className="truncate flex-1">{item.label}</span>
                              {item.badge && (
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                    active
                                      ? 'bg-white/20 text-current'
                                      : 'bg-[var(--cb-primary-soft)] text-[var(--cb-primary-ink)]'
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Right tools */}
          <div className="flex items-center gap-2 justify-self-end">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Jump to page or action"
              className="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-[var(--cb-glass-2)] px-3.5 text-xs font-medium text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-rim)] backdrop-blur-md transition-colors hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)]"
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden rounded bg-[var(--cb-well)] px-1.5 py-0.5 text-[10px] font-semibold xl:inline">
                ⌘K
              </kbd>
            </button>

            {user && user.memberships.length > 1 ? (
              <div className="hidden items-center gap-1.5 rounded-full bg-[var(--cb-glass-2)] px-3 py-2 text-xs font-semibold shadow-[inset_0_0_0_1px_var(--cb-rim)] md:flex">
                <Building2 className="h-3.5 w-3.5 cb-muted" />
                <select
                  aria-label="Switch organization"
                  value={user.activeOrg?.id ?? ''}
                  onChange={(e) => void switchOrg(e.target.value)}
                  className="cursor-pointer bg-transparent text-xs font-semibold text-[var(--cb-text)] focus:outline-none"
                >
                  {user.memberships.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[var(--cb-float)] text-[var(--cb-text)]">
                      {m.name} ({ROLE_LABELS[m.role]})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              user?.activeOrg && (
                <div className="hidden items-center gap-1.5 rounded-full bg-[var(--cb-glass-2)] px-3 py-2 text-xs font-semibold text-[var(--cb-text)] shadow-[inset_0_0_0_1px_var(--cb-rim)] xl:flex">
                  <span className="max-w-[140px] truncate">{user.activeOrg.name}</span>
                  <span className="cb-faint">·</span>
                  <span className="cb-muted">{ROLE_LABELS[user.activeOrg.role]}</span>
                </div>
              )
            )}

            <button
              type="button"
              onClick={() => go('/settings')}
              title={user?.name ? `${user.name} · ${user.activeOrg ? ROLE_LABELS[user.activeOrg.role] : ''}` : 'Settings'}
              className="grid h-10 w-10 cursor-pointer place-items-center rounded-full bg-[var(--cb-glass-2)] p-0.5 shadow-[inset_0_0_0_1px_var(--cb-rim)]"
            >
              <span className="cb-av h-8 w-8 text-[11px]" style={{ '--h': '206' } as React.CSSProperties}>
                {initialsOf(user?.name)}
              </span>
              <span className="sr-only">Signed in as {user?.name ?? 'User'}</span>
            </button>
          </div>
        </header>

        {/* Scrollable route viewport (no z-index stacking context so page drawers/modals render above header & dock) */}
        <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-[112px] pt-1 sm:px-6 lg:pb-10 lg:pl-[96px] lg:pr-7">
          <div className="mx-auto w-full max-w-[100rem] space-y-4">
            {/* Secondary glass PillTabs for multi-page groups */}
            {subItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <CorbelPillTabs<string>
                  variant="glass"
                  label={`Pages in ${activeTopGroup?.label ?? 'section'}`}
                  value={activeSubPath}
                  items={subItems}
                  onSelect={go}
                />
              </div>
            )}

            {healthQ.data?.ephemeralStorage && !hideStorageWarn && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-amber-300/60 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="flex-1">
                  <strong>Temporary file storage active:</strong> Bind <code className="font-mono">FILES_KV</code> and set <code className="font-mono">STORAGE_BACKEND=&quot;kv&quot;</code> for persistent storage.
                </div>
                <button
                  type="button"
                  onClick={() => setHideStorageWarn(true)}
                  aria-label="Dismiss storage warning"
                  className="cursor-pointer rounded p-0.5 hover:bg-amber-200/60"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <Outlet />
          </div>
        </main>

        {/* All Pages Popover (desktop left-dock popover / mobile bottom sheet) */}
        <AnimatePresence>
          {moreSheet && (
            <>
              <motion.button
                type="button"
                tabIndex={-1}
                aria-label="Close all pages"
                onClick={() => {
                  setMoreSheet(false);
                  sheetBtnRef.current?.focus();
                }}
                className="fixed inset-0 z-[44] bg-black/30 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              />
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="All pages"
                className="cb-float fixed inset-x-3 bottom-[calc(max(12px,env(safe-area-inset-bottom))+68px)] z-[45] mx-auto max-h-[calc(100dvh-120px)] max-w-[380px] overflow-y-auto rounded-[24px] p-3 lg:inset-x-auto lg:bottom-auto lg:left-[88px] lg:top-1/2 lg:mx-0 lg:max-h-[82vh] lg:w-[460px] lg:max-w-[calc(100vw-110px)] lg:-translate-y-1/2"
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.16 } }}
                transition={{ duration: 0.28, ease: BACK }}
              >
                <div className="flex items-center justify-between px-2 pb-2 pt-0.5">
                  <p className="text-[15px] font-bold">All Features</p>
                  <button
                    type="button"
                    onClick={() => setMoreSheet(false)}
                    aria-label="Close"
                    className="cb-muted grid h-8 w-8 cursor-pointer place-items-center rounded-full hover:bg-[var(--cb-well)]"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {groups.map(([group, items]) => (
                    <div key={group}>
                      <p className="cb-faint px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em]">
                        {group}
                      </p>
                      <ul className="m-0 grid list-none gap-0.5 p-0">
                        {items.map((item) => {
                          const Icon = item.icon;
                          const active = matchesPath(location.pathname, item.to);
                          return (
                            <li key={item.to}>
                              <button
                                type="button"
                                onClick={() => go(item.to)}
                                className={`flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5 text-left text-[12.5px] font-semibold transition-colors ${
                                  active
                                    ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]'
                                    : 'text-[var(--cb-text)] hover:bg-[var(--cb-well)]'
                                }`}
                              >
                                <Icon size={15} className={active ? '' : 'cb-muted'} />
                                <span className="truncate flex-1">{item.label}</span>
                                {item.badge && (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                      active
                                        ? 'bg-white/20 text-current'
                                        : 'bg-[var(--cb-primary-soft)] text-[var(--cb-primary-ink)]'
                                    }`}
                                  >
                                    {item.badge}
                                  </span>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
                <div className="mt-3 border-t border-[var(--cb-line)] pt-2 lg:hidden">
                  <button
                    type="button"
                    onClick={() => void logout().then(() => navigate('/login'))}
                    className="flex h-10 w-full cursor-pointer items-center gap-3 rounded-[12px] px-3 text-left text-[13.5px] font-semibold text-rose-600 hover:bg-rose-500/10"
                  >
                    <LogOut size={16} />
                    Sign out
                  </button>
                </div>
              </motion.div>
            </>
          )}
        </AnimatePresence>

        {/* Ctrl+K Command Palette */}
        {paletteOpen && (
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 px-4 pt-[12vh] backdrop-blur-[4px]"
            onClick={() => setPaletteOpen(false)}
          >
            <div
              className="cb-float w-full max-w-lg overflow-hidden rounded-[22px]"
              onClick={(e) => e.stopPropagation()}
            >
              <Command className="flex flex-col">
                <div className="flex items-center border-b border-[var(--cb-line)] px-4">
                  <Search className="mr-2 h-4 w-4 cb-muted" />
                  <Command.Input
                    autoFocus
                    value={search}
                    onValueChange={setSearch}
                    placeholder="Search pages, workflows, AI tools…"
                    className="h-12 w-full bg-transparent text-sm text-[var(--cb-text)] placeholder:text-[var(--cb-faint)] focus:outline-none"
                  />
                </div>
                <Command.List className="max-h-80 overflow-y-auto p-2">
                  <Command.Empty className="py-8 text-center text-xs cb-muted">
                    No matching pages found.
                  </Command.Empty>
                  {groups.map(([group, items]) => (
                    <Command.Group
                      key={group}
                      heading={group}
                      className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider cb-faint"
                    >
                      {items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <Command.Item
                            key={item.to}
                            value={`${item.label} ${item.group}`}
                            onSelect={() => {
                              setPaletteOpen(false);
                              setSearch('');
                              navigate(item.to);
                            }}
                            className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-[var(--cb-text)] aria-selected:bg-[var(--cb-pill)] aria-selected:text-[var(--cb-on-pill)]"
                          >
                            <Icon className="h-4 w-4" />
                            <span>{item.label}</span>
                          </Command.Item>
                        );
                      })}
                    </Command.Group>
                  ))}
                </Command.List>
              </Command>
            </div>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
