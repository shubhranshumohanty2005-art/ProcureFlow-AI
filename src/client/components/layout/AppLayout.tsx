import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import {
  AlertTriangle,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Menu,
  Moon,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '@shared/constants.ts';
import { api } from '@/lib/api';
import { NAV_ITEMS } from '@/app/nav';
import { useAuth } from '@/app/AuthProvider';
import { useTheme } from '@/app/ThemeProvider';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { FlowFieldBackdrop } from '@/components/layout/FlowFieldBackdrop';

const LazyGlassDockSidebar = lazy(() =>
  import('@/components/layout/GlassDockSidebar').then((m) => ({
    default: m.GlassDockSidebar,
  })),
);

export function AppLayout() {
  const { user, logout, switchOrg } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hideStorageWarn, setHideStorageWarn] = useState(false);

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
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeRole = user?.activeOrg?.role;
  const groups = useMemo(() => {
    const map = new Map<string, typeof NAV_ITEMS>();
    for (const item of NAV_ITEMS) {
      if (item.roles && (!activeRole || !item.roles.includes(activeRole))) continue;
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [activeRole]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-surface border-r border-border dark:bg-[#0d1117]/82 dark:backdrop-blur-md dark:border-white/[0.08]">
      {/* Brand */}
      <div className="flex h-14 items-center justify-between px-4 border-b border-border shrink-0">
        <Link to="/dashboard" className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#4F46E5] text-white shadow-xs">
            <Sparkles className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="truncate">
              <div className="text-sm font-semibold tracking-tight text-foreground">
                ProcureFlow <span className="text-[#4F46E5]">AI</span>
              </div>
              <div className="text-[10px] text-muted truncate">
                {user?.activeOrg?.name ?? 'Workspace'}
              </div>
            </div>
          )}
        </Link>
        <button
          onClick={() => setCollapsed((v) => !v)}
          className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground cursor-pointer"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Nav Groups */}
      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-4">
        {groups.map(([group, items]) => (
          <div key={group}>
            {!collapsed && (
              <div className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted/80">
                {group}
              </div>
            )}
            <div className="space-y-0.5">
              {items.map((item) => {
                const active =
                  location.pathname === item.to ||
                  (item.to !== '/dashboard' && location.pathname.startsWith(item.to + '/'));
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
                      active
                        ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'text-slate-600 hover:bg-surface-muted hover:text-foreground dark:text-slate-400',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate flex-1">{item.label}</span>}
                    {!collapsed && item.badge && (
                      <span className="rounded-md bg-indigo-100 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-300">
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* User footer */}
      <div className="border-t border-border p-3 shrink-0">
        {!collapsed ? (
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-[#4F46E5] dark:bg-indigo-950 dark:text-indigo-300">
              {user?.name ? user.name.slice(0, 2).toUpperCase() : '—'}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-foreground">{user?.name}</div>
              <div className="truncate text-[11px] text-muted">
                {user?.activeOrg ? ROLE_LABELS[user.activeOrg.role] : 'No Org'}
              </div>
            </div>
            <button
              onClick={() => void logout().then(() => navigate('/login'))}
              title="Sign out"
              className="rounded-md p-1.5 text-muted hover:bg-surface-muted hover:text-rose-600 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <button
            onClick={() => void logout().then(() => navigate('/login'))}
            title="Sign out"
            className="flex w-full justify-center rounded-md p-2 text-muted hover:bg-surface-muted hover:text-rose-600 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div data-workspace="app" className="relative flex h-screen w-full overflow-hidden bg-background dark:bg-transparent">
      {theme === 'dark' && <FlowFieldBackdrop />}

      {/* Desktop sidebar: ThreeUI Liquid Glass dock in dark mode, classic sidebar in light mode */}
      <aside
        className={cn(
          'relative z-10 hidden lg:block shrink-0 transition-all duration-200',
          collapsed ? 'w-16' : theme === 'dark' ? 'w-64' : 'w-60',
        )}
      >
        {theme === 'dark' ? (
          <Suspense fallback={<div className="h-full w-full border-r border-white/[0.08] bg-[#0d1117]" />}>
            <LazyGlassDockSidebar
              user={user}
              groups={groups}
              collapsed={collapsed}
              onToggleCollapse={() => setCollapsed((v) => !v)}
              onLogout={() => void logout().then(() => navigate('/login'))}
            />
          </Suspense>
        ) : (
          sidebarContent
        )}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative w-64 max-w-[80vw] h-full z-10">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-2 top-3 rounded-md p-1 text-muted hover:bg-surface-muted"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main area */}
      <div className="relative z-20 flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top bar */}
        <header className="flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:px-6 shrink-0 dark:border-white/[0.08] dark:bg-[#0d1117]/80 dark:backdrop-blur-md">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg p-2 text-muted hover:bg-surface-muted cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              onClick={() => setPaletteOpen(true)}
              className="flex h-9 w-56 sm:w-72 items-center gap-2 rounded-lg border border-border bg-surface-muted/60 px-3 text-xs text-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate flex-1 text-left">Jump to page or action…</span>
              <kbd className="hidden sm:inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Organization switcher (only shown when user belongs to multiple orgs) */}
            {user && user.memberships.length > 1 ? (
              <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-border bg-surface-muted/40 px-2 py-1">
                <Building2 className="h-3.5 w-3.5 text-[#4F46E5]" />
                <select
                  aria-label="Switch organization"
                  value={user.activeOrg?.id ?? ''}
                  onChange={(e) => void switchOrg(e.target.value)}
                  className="bg-transparent text-xs font-medium text-foreground focus:outline-none cursor-pointer"
                >
                  {user.memberships.map((m) => (
                    <option key={m.id} value={m.id} className="bg-surface text-foreground">
                      {m.name} ({ROLE_LABELS[m.role]})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              user?.activeOrg && (
                <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-border bg-surface-muted/40 px-2.5 py-1 text-xs font-medium text-foreground">
                  <Building2 className="h-3.5 w-3.5 text-[#4F46E5]" />
                  <span className="max-w-[180px] truncate">{user.activeOrg.name}</span>
                  <span className="text-muted">·</span>
                  <span className="text-muted">{ROLE_LABELS[user.activeOrg.role]}</span>
                </div>
              )
            )}

            <Badge variant="brand" className="hidden sm:inline-flex">
              {user?.activeOrg?.currency === 'INR' || !user?.activeOrg?.currency
                ? 'INR (₹)'
                : user.activeOrg.currency}
            </Badge>

            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => navigate('/notifications')}
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
            </Button>

            <Button
              variant="ghost"
              size="icon-sm"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        {/* Scrollable route view */}
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">
            {healthQ.data?.ephemeralStorage && !hideStorageWarn && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                <div className="flex-1">
                  <strong>Temporary file storage active:</strong> Cloudflare KV file binding is not
                  enabled, so uploaded invoice/contract files are stored in temporary memory and may
                  be lost on Worker restart. Bind{' '}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">
                    FILES_KV
                  </code>{' '}
                  and set{' '}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">
                    STORAGE_BACKEND=&quot;kv&quot;
                  </code>{' '}
                  for persistent storage.
                </div>
                <button
                  onClick={() => setHideStorageWarn(true)}
                  aria-label="Dismiss storage warning"
                  className="rounded p-0.5 hover:bg-amber-200/60 dark:hover:bg-amber-900/60 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <Outlet />
          </div>
        </main>
      </div>

      {/* Ctrl+K Command Palette */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 pt-[12vh] px-4 backdrop-blur-[1px]"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <Command className="flex flex-col">
              <div className="flex items-center border-b border-border px-3">
                <Search className="h-4 w-4 text-muted mr-2" />
                <Command.Input
                  autoFocus
                  value={search}
                  onValueChange={setSearch}
                  placeholder="Search pages, workflows, AI tools…"
                  className="h-12 w-full bg-transparent text-sm text-foreground placeholder:text-muted focus:outline-none"
                />
              </div>
              <Command.List className="max-h-80 overflow-y-auto p-2">
                <Command.Empty className="py-8 text-center text-xs text-muted">
                  No matching pages found.
                </Command.Empty>
                {groups.map(([group, items]) => (
                  <Command.Group key={group} heading={group} className="text-[10px] font-semibold uppercase tracking-wider text-muted px-2 py-1.5">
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
                          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-normal text-foreground aria-selected:bg-indigo-50 aria-selected:text-[#4F46E5] dark:aria-selected:bg-indigo-950/60 dark:aria-selected:text-indigo-300 cursor-pointer"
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
  );
}
