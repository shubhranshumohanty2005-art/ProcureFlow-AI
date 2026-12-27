import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  LogOut,
  Plus,
  Sparkles,
} from 'lucide-react';
import { ROLE_LABELS } from '@shared/constants.ts';
import type { AuthUser } from '@shared/types.ts';
import type { NavItem } from '@/app/nav';
import { createTopDockController, type TopDockOptions } from '@/vendor/threeui/animated-top-dock/topDockController';
import '@/vendor/threeui/animated-top-dock/animated-top-dock.css';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const GLASS_DOCK_CONFIG = {
  particles: 22,
  thickness: 0.115,
  dispersion: 0.05,
  specular: 0.85,
  rim: 0.5,
  drift: 1,
  proximity: 44,
  spring: 0.19,
  damping: 0.7,
  widthGrowth: 17,
  heightGrowth: 20,
  drop: 11,
} as const;

type ShaderField = {
  resize: (width: number, height: number) => void;
  render: (now: number) => void;
  setPointer?: (x: number, y: number) => void;
  dispose: () => void;
};

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function canCreateRequests(role: string | undefined): boolean {
  return Boolean(role && role !== 'vendor');
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(readReducedMotion);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/**
 * Lazy-loaded WebGL glass bead field using exact vendored ThreeUI shader.
 * Pauses on hidden tab / offscreen, stops for reduced motion, falls back cleanly on WebGL error,
 * and disposes every GPU resource and listener on unmount.
 */
function useGlassField(active: boolean) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [factory, setFactory] = useState<{ create: (canvas: HTMLCanvasElement) => ShaderField } | null>(null);

  useEffect(() => {
    if (!active || webglFailed) return undefined;
    let cancelled = false;
    import('@/vendor/threeui/animated-top-dock/glassParticleField')
      .then(({ createGlassParticleField }) => {
        if (!cancelled) {
          setFactory({
            create: (canvas: HTMLCanvasElement) =>
              createGlassParticleField(canvas, () => ({
                count: GLASS_DOCK_CONFIG.particles,
                thickness: GLASS_DOCK_CONFIG.thickness,
                dispersion: GLASS_DOCK_CONFIG.dispersion,
                specular: GLASS_DOCK_CONFIG.specular,
                rim: GLASS_DOCK_CONFIG.rim,
                drift: GLASS_DOCK_CONFIG.drift,
              })),
          });
        }
      })
      .catch(() => {
        if (!cancelled) setWebglFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, webglFailed]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!active || webglFailed || !factory || !host || !canvas) return undefined;

    let field: ShaderField;
    try {
      field = factory.create(canvas);
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    let frame = 0;
    let visible = true;
    let disposed = false;
    let bounds = host.getBoundingClientRect();

    const shouldRun = () => visible && !document.hidden && !disposed;
    const stopLoop = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    const startLoop = () => {
      if (!frame && shouldRun()) {
        frame = requestAnimationFrame(tick);
      }
    };

    const resize = () => {
      bounds = host.getBoundingClientRect();
      field.resize(bounds.width, bounds.height);
    };

    const tick = (now: number) => {
      frame = 0;
      if (!shouldRun()) return;
      field.resize(bounds.width, bounds.height);
      field.render(now);
      frame = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      field.setPointer?.(
        ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * 2 - 1,
        -((((event.clientY - bounds.top) / Math.max(1, bounds.height)) * 2) - 1),
      );
    };

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      stopLoop();
      setWebglFailed(true);
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    const intersection =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = entry?.isIntersecting ?? true;
            if (visible) startLoop();
            else stopLoop();
          })
        : null;

    resizeObserver?.observe(host);
    intersection?.observe(host);
    host.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    canvas.addEventListener('webglcontextlost', onContextLost);
    resize();
    startLoop();

    return () => {
      disposed = true;
      stopLoop();
      resizeObserver?.disconnect();
      intersection?.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      field.dispose();
    };
  }, [active, factory, webglFailed]);

  return { hostRef, canvasRef, webglFailed };
}

function GlassDockNav({
  groups,
  collapsed,
  prefersReducedMotion,
}: {
  groups: [string, NavItem[]][];
  collapsed: boolean;
  prefersReducedMotion: boolean;
}) {
  const navRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const root = navRef.current;
    if (!root || prefersReducedMotion) return undefined;
    if (typeof window === 'undefined' || typeof ResizeObserver === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const getOptions = (): TopDockOptions => ({
      proximity: GLASS_DOCK_CONFIG.proximity,
      spring: GLASS_DOCK_CONFIG.spring,
      damping: GLASS_DOCK_CONFIG.damping,
      widthGrowth: GLASS_DOCK_CONFIG.widthGrowth,
      heightGrowth: GLASS_DOCK_CONFIG.heightGrowth,
      drop: GLASS_DOCK_CONFIG.drop,
      axis: 'y',
      distribute: false,
      lockTrack: false,
    });
    return createTopDockController(root, getOptions);
  }, [prefersReducedMotion]);

  return (
    <div
      className={`atd-glass__scroll${collapsed ? ' atd-glass__scroll--collapsed' : ''}`}
      data-dock-frame
    >
      <nav
        ref={navRef}
        className="atd-glass__dock"
        aria-label="Primary"
        data-dock-state={prefersReducedMotion ? 'static' : 'idle'}
        data-dock-max="0.00"
      >
        {groups.map(([group, items], groupIdx) => (
          <div key={group} className={groupIdx > 0 ? 'mt-1' : ''}>
            {!collapsed ? (
              <div className="atd-glass__group-label">{group}</div>
            ) : (
              groupIdx > 0 && <div className="atd-glass__hairline" aria-hidden="true" />
            )}
            <div className="flex flex-col gap-[3px]">
              {items.map((item) => {
                const active =
                  location.pathname === item.to ||
                  (item.to !== '/dashboard' && location.pathname.startsWith(`${item.to}/`));
                const Icon = item.icon;
                return (
                  <button
                    key={item.to}
                    type="button"
                    data-dock-item
                    className="atd-glass__item"
                    aria-pressed={active}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? item.label : undefined}
                    onClick={() => navigate(item.to)}
                  >
                    <span className="atd-glass__icon" aria-hidden="true">
                      <Icon />
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && item.badge && (
                      <span className="atd-glass__badge">{item.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    </div>
  );
}

export function GlassDockSidebar({
  user,
  groups,
  collapsed,
  onToggleCollapse,
  onLogout,
}: {
  user: AuthUser | null;
  groups: [string, NavItem[]][];
  collapsed: boolean;
  onToggleCollapse: () => void;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const prefersReducedMotion = usePrefersReducedMotion();
  const { hostRef, canvasRef, webglFailed } = useGlassField(!prefersReducedMotion);
  const showNewRequest = canCreateRequests(user?.activeOrg?.role);
  const navKey = `${groups.map(([, items]) => items.map((i) => i.to).join(',')).join('|')}|${collapsed ? 'c' : 'e'}`;

  // Clean plain dark sidebar fallback if WebGL initialization or context fails
  if (webglFailed) {
    return (
      <div
        data-testid="glass-dock-fallback"
        className="flex h-full flex-col border-r border-white/[0.08] bg-[#0d1117] text-slate-100"
      >
        <div className="flex h-14 items-center justify-between border-b border-white/[0.08] px-3 shrink-0">
          <Link to="/dashboard" className="flex items-center gap-2 overflow-hidden">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#4F46E5] text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-white">ProcureFlow AI</div>
                <div className="truncate text-[10px] text-slate-400">
                  {user?.activeOrg?.name ?? 'Workspace'}
                </div>
              </div>
            )}
          </Link>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-2 py-3 space-y-3">
          {groups.map(([group, items]) => (
            <div key={group}>
              {!collapsed && (
                <div className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {group}
                </div>
              )}
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      title={collapsed ? item.label : undefined}
                      className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {showNewRequest && (
          <div className="px-3 pb-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/requests?new=1')}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-[#0d0f16] hover:bg-slate-200 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {!collapsed && <span>New request</span>}
            </button>
          </div>
        )}

        <div className="border-t border-white/[0.08] p-3 shrink-0">
          <div className="flex items-center gap-2">
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-white">{user?.name}</div>
                <div className="truncate text-[10px] text-slate-400">
                  {user?.activeOrg ? ROLE_LABELS[user.activeOrg.role] : 'No Org'}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      data-testid="glass-dock-sidebar"
      data-reduced-motion={prefersReducedMotion ? 'true' : 'false'}
      className="animated-top-dock-component atd-glass atd-glass--sidebar"
      data-dock-frame
    >
      {!prefersReducedMotion && (
        <canvas ref={canvasRef} className="atd-glass__field" aria-hidden="true" />
      )}

      <aside
        className={`atd-glass__rail${collapsed ? ' atd-glass__rail--collapsed' : ''}`}
      >
        {/* Brand header */}
        <div className="relative flex items-center justify-between gap-1 shrink-0">
          <Link
            to="/dashboard"
            className={`atd-glass__brand min-w-0 flex-1${collapsed ? ' justify-center px-0' : ''}`}
          >
            <span className="atd-glass__mark shrink-0 flex items-center justify-center bg-[#4F46E5] text-white" aria-hidden="true">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            {!collapsed && (
              <span className="min-w-0 flex flex-col">
                <span className="atd-glass__word truncate">ProcureFlow AI</span>
                <span className="atd-glass__org">{user?.activeOrg?.name ?? 'Workspace'}</span>
              </span>
            )}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="mr-1 rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="relative flex w-full justify-center rounded-md py-1 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}

        <span className="atd-glass__hairline shrink-0" aria-hidden="true" />

        {/* Real routes with exact vertical glass dock spring physics */}
        <GlassDockNav
          key={navKey}
          groups={groups}
          collapsed={collapsed}
          prefersReducedMotion={prefersReducedMotion}
        />

        <span className="atd-glass__hairline shrink-0" aria-hidden="true" />

        {/* Real primary action replacing "Get the app" (hidden for vendor role) */}
        {showNewRequest && (
          <button
            type="button"
            className={`atd-glass__cta shrink-0${collapsed ? ' justify-center px-0' : ''}`}
            onClick={() => navigate('/requests?new=1')}
            title={collapsed ? 'New request' : undefined}
          >
            {!collapsed && <span>New request</span>}
            <Plus aria-hidden="true" />
          </button>
        )}

        {/* Signed-in user & sign out */}
        <div className={`relative flex items-center gap-2 px-1.5 pt-1 shrink-0${collapsed ? ' justify-center' : ''}`}>
          {!collapsed && (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15 text-[10px] font-semibold text-white">
              {user?.name ? user.name.slice(0, 2).toUpperCase() : '—'}
            </div>
          )}
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11px] font-medium text-white">{user?.name}</div>
              <div className="truncate text-[10px] text-white/55">
                {user?.activeOrg ? ROLE_LABELS[user.activeOrg.role] : 'No Org'}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-md p-1.5 text-white/65 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </aside>
    </div>
  );
}
