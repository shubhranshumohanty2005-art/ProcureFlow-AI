import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'framer-motion';
import { ArrowUp, Check, Info } from 'lucide-react';
import type { CorbelPalette } from '@/app/ThemeProvider';

const EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
const BACK: [number, number, number, number] = [0.22, 1, 0.36, 1];
const CALM: [number, number, number, number] = [0.22, 1, 0.36, 1];

const fillY = (v: number, max: number) => (max <= 0 ? 100 : (1 - Math.min(1, Math.max(0, v) / max)) * 100);

// eslint-disable-next-line react-refresh/only-export-components
export const CORBEL_PALETTE_OPTIONS: { id: CorbelPalette; label: string; sw: string[] }[] = [
  { id: 'mono', label: 'Mono', sw: ['#121212', '#ffffff', '#e2e2de', '#a6a6a1'] },
  { id: 'pastel', label: 'Pastel', sw: ['#a9d2f1', '#a7e1ca', '#f1e08f', '#f6b4a3'] },
  { id: 'ocean', label: 'Ocean', sw: ['#173f5f', '#9fcbef', '#9fdce0', '#8fc6d6'] },
  { id: 'sage', label: 'Sage', sw: ['#234a3a', '#bfe0c4', '#ece2a8', '#e9c9a7'] },
];

export function CorbelCount({
  value,
  format,
  duration = 1.1,
  delay = 0,
  className,
}: {
  value: number;
  format: (n: number) => string;
  duration?: number;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const text = useTransform(mv, (v) => format(v));
  useEffect(() => {
    if (reduce) {
      mv.set(value);
      return;
    }
    const c = animate(mv, value, { duration, delay, ease: [0.33, 1, 0.68, 1] });
    return () => c.stop();
  }, [value, duration, delay, reduce, mv]);
  return <motion.span className={className}>{text}</motion.span>;
}

export function CorbelDelta({ value, suffix = '%' }: { value: number; suffix?: string }) {
  const down = value < 0;
  return (
    <span className={`cb-delta ${down ? 'is-down' : ''}`}>
      <ArrowUp size={11} strokeWidth={2.4} aria-hidden="true" />
      <span className="sr-only">{down ? 'down ' : 'up '}</span>
      {Math.abs(value).toFixed(Math.abs(value) % 1 === 0 ? 0 : 1)}
      {suffix}
    </span>
  );
}

export function CorbelInfoDot({ text }: { text: string }) {
  return (
    <span
      className="cb-faint inline-grid place-items-center rounded-full"
      tabIndex={0}
      role="note"
      aria-label={text}
      title={text}
    >
      <Info size={13} aria-hidden="true" />
    </span>
  );
}

export function CorbelRiseTitle({ text, className = '' }: { text: string; className?: string }) {
  const words = text.split(' ');
  let n = 0;
  return (
    <h1
      aria-label={text}
      className={`text-2xl font-semibold leading-[1.08] tracking-[-0.025em] text-foreground sm:text-[28px] ${className}`}
    >
      {words.map((w, wi) => (
        <span key={`${text}-${wi}`} aria-hidden="true">
          <span className="inline-block overflow-hidden pb-[0.08em] -mb-[0.08em] align-top">
            {[...w].map((c, ci) => {
              const d = n++ * 0.018;
              return (
                <motion.span
                  key={ci}
                  className="inline-block"
                  initial={{ y: '108%' }}
                  animate={{ y: 0 }}
                  transition={{ duration: 0.72, ease: EXPO, delay: d }}
                >
                  {c}
                </motion.span>
              );
            })}
          </span>
          {wi < words.length - 1 ? ' ' : null}
        </span>
      ))}
    </h1>
  );
}

export function CorbelSegmented<T extends string>({
  items,
  value,
  onChange,
  label,
  small = false,
  tabs = false,
  counts,
}: {
  items: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  small?: boolean;
  tabs?: boolean;
  counts?: Partial<Record<T, number>>;
}) {
  const i = Math.max(
    0,
    items.findIndex((x) => x.id === value),
  );
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const n = (i + (e.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length;
    const next = items[n];
    if (!next) return;
    onChange(next.id);
    const btn = e.currentTarget.querySelectorAll('button')[n];
    btn?.focus();
  };
  return (
    <div
      role={tabs ? 'tablist' : 'group'}
      aria-label={label}
      onKeyDown={onKey}
      className="cb-well relative inline-grid auto-cols-fr grid-flow-col rounded-full p-[3px]"
    >
      <span
        className="pointer-events-none absolute inset-y-[3px] left-[3px]"
        style={{ width: `calc((100% - 6px) / ${Math.max(items.length, 1)})` }}
        aria-hidden="true"
      >
        <motion.span
          className="block h-full rounded-full bg-[var(--cb-glass-3)] shadow-[0_2px_8px_rgba(20,40,56,.12)]"
          initial={false}
          animate={{ x: `${i * 100}%` }}
          transition={{ duration: 0.45, ease: EXPO }}
        />
      </span>
      {items.map((it) => {
        const on = it.id === value;
        const n = counts?.[it.id];
        return (
          <button
            key={it.id}
            type="button"
            role={tabs ? 'tab' : undefined}
            aria-selected={tabs ? on : undefined}
            aria-pressed={tabs ? undefined : on}
            tabIndex={tabs && !on ? -1 : 0}
            onClick={() => onChange(it.id)}
            className={`relative z-[1] inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors ${
              small ? 'h-7 px-3 text-xs' : 'h-8 px-3.5 text-[12.5px]'
            } ${on ? 'text-[var(--cb-text)]' : 'cb-muted hover:text-[var(--cb-text)]'}`}
          >
            {it.label}
            {n !== undefined && (
              <span
                className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-semibold leading-[18px] transition-colors ${
                  on
                    ? 'bg-[var(--cb-primary-soft)] text-[var(--cb-primary-ink)]'
                    : 'cb-well cb-faint'
                }`}
              >
                {n}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CorbelMiniBars({ values, delay = 0.25 }: { values: number[]; delay?: number }) {
  const max = Math.max(...values, 1);
  return (
    <span className="flex h-[38px] items-stretch gap-[5px]" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className="cb-well relative w-[12px] overflow-hidden rounded-[5px]">
          <motion.span
            className="absolute inset-0 rounded-[5px]"
            style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
            initial={{ y: '100%' }}
            animate={{ y: `${fillY(v, max)}%` }}
            transition={{ duration: 0.9, ease: EXPO, delay: delay + i * 0.08 }}
          />
        </span>
      ))}
    </span>
  );
}

export function CorbelSpark({ values, delay = 0.3 }: { values: number[]; delay?: number }) {
  const id = useId().replace(/:/g, '');
  const pts = values.length >= 2 ? values : [0, ...values];
  const lo = Math.min(...pts) * 0.9;
  const hi = Math.max(...pts, lo + 1);
  const xy = pts.map(
    (v, i) => [4 + i * (76 / Math.max(pts.length - 1, 1)), 34 - ((v - lo) / (hi - lo)) * 28] as const,
  );
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const end = xy[xy.length - 1] ?? [80, 20];
  return (
    <svg viewBox="0 0 84 40" className="h-9 w-[78px] overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0.28 }} />
          <stop offset="1" style={{ stopColor: 'var(--cb-c1)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <motion.path
        d={`${line} L80 40 L4 40 Z`}
        fill={`url(#${id}g)`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.7, delay: delay + 0.45 }}
      />
      <motion.path
        d={line}
        fill="none"
        stroke="var(--cb-c1)"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.1, ease: IN_OUT, delay }}
      />
      <motion.circle
        cx={end[0]}
        cy={end[1]}
        r={3.2}
        fill="var(--cb-surface)"
        stroke="var(--cb-c1)"
        strokeWidth={2.2}
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ duration: 0.45, ease: BACK, delay: delay + 0.9 }}
      />
    </svg>
  );
}

export function CorbelMiniRing({ pct, delay = 0.25 }: { pct: number; delay?: number }) {
  const clamped = Math.min(100, Math.max(0, pct));
  return (
    <span className="relative h-[44px] w-[44px]" aria-hidden="true">
      <svg viewBox="0 0 44 44" className="h-full w-full -rotate-90">
        <circle cx="22" cy="22" r="17" fill="none" strokeWidth={5} stroke="var(--cb-well)" />
        <motion.circle
          cx="22"
          cy="22"
          r="17"
          fill="none"
          strokeWidth={5}
          stroke="var(--cb-c3)"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: clamped / 100 }}
          transition={{ duration: 1.2, ease: IN_OUT, delay }}
        />
      </svg>
      <b className="absolute inset-0 grid place-items-center text-[10.5px] font-semibold tabular-nums">
        <CorbelCount value={clamped} format={(n) => `${Math.round(n)}%`} duration={1.1} delay={delay} />
      </b>
    </span>
  );
}

export function CorbelEqualiser({ values, delay = 0.25 }: { values: number[]; delay?: number }) {
  const max = Math.max(...values, 1);
  return (
    <span className="flex h-[38px] items-stretch gap-[3px]" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className="cb-well relative w-[5px] overflow-hidden rounded-[3px]">
          <motion.span
            className="absolute inset-0 rounded-[3px]"
            style={{ background: i === values.length - 1 ? 'var(--cb-primary)' : 'var(--cb-c2)' }}
            initial={{ y: '100%' }}
            animate={{ y: `${fillY(v, max)}%` }}
            transition={{ duration: 0.85, ease: EXPO, delay: delay + i * 0.04 }}
          />
        </span>
      ))}
    </span>
  );
}

const TICKS = 31;
const GAUGE_ARC = 'M30 125 A90 90 0 0 1 210 125';
const TICK_LINES = Array.from({ length: TICKS }, (_, i) => {
  const a = Math.PI - (i / (TICKS - 1)) * Math.PI;
  const r1 = 104;
  const r2 = i % 5 === 0 ? 113 : 109;
  return {
    x1: 120 + r1 * Math.cos(a),
    y1: 125 - r1 * Math.sin(a),
    x2: 120 + r2 * Math.cos(a),
    y2: 125 - r2 * Math.sin(a),
  };
});

export function CorbelGauge({
  score,
  label = 'Procurement health score',
  unitLabel = 'of 100 points',
}: {
  score: number;
  label?: string;
  unitLabel?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(score)));
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const v = useMotionValue(reduce ? clamped : 0);
  useEffect(() => {
    if (reduce) {
      v.set(clamped);
      return;
    }
    const c = animate(v, clamped, { duration: 1.5, delay: 0.25, ease: IN_OUT });
    return () => c.stop();
  }, [clamped, reduce, v]);
  const len = useTransform(v, (x) => x / 100);
  const kx = useTransform(v, (x) => 120 + 90 * Math.cos(Math.PI - (x / 100) * Math.PI));
  const ky = useTransform(v, (x) => 125 - 90 * Math.sin(Math.PI - (x / 100) * Math.PI));
  const txt = useTransform(v, (x) => String(Math.round(x)));
  const [lit, setLit] = useState(reduce ? Math.round((clamped / 100) * (TICKS - 1)) : -1);
  useMotionValueEvent(v, 'change', (x) => {
    const n = x > 0.5 ? Math.round((x / 100) * (TICKS - 1)) : -1;
    setLit((p) => (p === n ? p : n));
  });
  return (
    <div className="relative mx-auto w-full max-w-[260px]">
      <svg
        viewBox="0 0 240 136"
        className="block h-auto w-full overflow-visible"
        role="img"
        aria-label={`${label}: ${clamped} of 100`}
      >
        <defs>
          <linearGradient id={`${id}g`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" style={{ stopColor: 'var(--cb-c2)' }} />
            <stop offset=".55" style={{ stopColor: 'var(--cb-c1)' }} />
            <stop offset="1" style={{ stopColor: 'var(--cb-c4)' }} />
          </linearGradient>
        </defs>
        <g>
          {TICK_LINES.map((t, i) => (
            <line
              key={i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke="var(--cb-primary)"
              strokeWidth={2}
              strokeLinecap="round"
              style={{ opacity: i <= lit ? 0.85 : 0.16, transition: 'opacity .25s' }}
            />
          ))}
        </g>
        <path
          d={GAUGE_ARC}
          fill="none"
          stroke="var(--cb-well)"
          strokeWidth={16}
          strokeLinecap="round"
        />
        <motion.path
          d={GAUGE_ARC}
          fill="none"
          stroke={`url(#${id}g)`}
          strokeWidth={16}
          strokeLinecap="round"
          style={{ pathLength: len }}
        />
        <motion.circle
          r={10}
          cx={kx}
          cy={ky}
          fill="var(--cb-surface)"
          stroke="var(--cb-primary)"
          strokeWidth={3}
        />
        <motion.circle r={4} cx={kx} cy={ky} fill="var(--cb-primary)" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 grid justify-items-center gap-0.5">
        <motion.b className="text-[32px] font-semibold leading-none tracking-[-0.035em] tabular-nums">
          {txt}
        </motion.b>
        <small className="cb-faint text-[11px]">{unitLabel}</small>
      </div>
    </div>
  );
}

export interface LensBarPoint {
  label: string;
  value: number;
  secondary: number;
}

export function CorbelLensBarChart({
  data,
  formatValue,
  formatAxis,
  primaryLabel = 'Spend',
  secondaryLabel = 'Budget',
}: {
  data: LensBarPoint[];
  formatValue: (v: number) => string;
  formatAxis: (v: number) => string;
  primaryLabel?: string;
  secondaryLabel?: string;
}) {
  const [pinned, setPinned] = useState(Math.max(0, data.length - 1));
  const [shown, setShown] = useState(Math.max(0, data.length - 1));
  const colsRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [plotH, setPlotH] = useState(180);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e && e.contentRect.height > 40) setPlotH(e.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (data.length === 0) return null;
  const maxVal = Math.max(...data.map((d) => Math.max(d.value, d.secondary)), 1) * 1.12;
  const avg = data.reduce((s, d) => s + d.value, 0) / data.length;
  const activeIdx = Math.min(shown, data.length - 1);
  const active = data[activeIdx]!;
  const pctDiff =
    active.secondary > 0 ? ((active.value - active.secondary) / active.secondary) * 100 : null;
  const barTop = (plotH * fillY(active.value, maxVal)) / 100;
  const tipY = Math.max(-8, Math.min(plotH - 92, barTop - 88));

  const nearest = (x: number) => {
    const box = colsRef.current?.getBoundingClientRect();
    if (!box || !box.width) return activeIdx;
    return Math.max(0, Math.min(data.length - 1, Math.floor(((x - box.left) / box.width) * data.length)));
  };

  return (
    <div className="relative flex min-h-[190px] flex-1 flex-col pb-6 pt-3">
      <div ref={plotRef} className="relative min-h-[140px] flex-1">
        {/* Horizontal dashed grid */}
        <div className="absolute inset-0 flex flex-col justify-between" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="relative h-0 pl-12">
              <i className="block border-t border-dashed border-[var(--cb-line-2)]" />
              <span className="cb-faint absolute -top-2 left-0 w-10 text-right text-[10px] tabular-nums">
                {formatAxis(maxVal * (1 - i / 4))}
              </span>
            </div>
          ))}
        </div>

        {/* Average line */}
        <motion.div
          className="pointer-events-none absolute left-12 right-0 top-0 z-[2] h-0 border-t-[1.5px] border-dashed border-[var(--cb-c4)]"
          initial={{ opacity: 0, y: plotH }}
          animate={{ opacity: 1, y: plotH * (1 - avg / maxVal) }}
          transition={{ duration: 0.9, ease: EXPO, delay: 0.35 }}
          aria-hidden="true"
        >
          <span className="absolute -top-[18px] right-0 rounded bg-[var(--cb-sea-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--cb-sea)] tabular-nums">
            avg {formatAxis(avg)}
          </span>
        </motion.div>

        <div
          ref={colsRef}
          role="group"
          aria-label={`Monthly ${primaryLabel} vs ${secondaryLabel}`}
          className="absolute inset-y-0 left-12 right-0 grid"
          style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse') setShown(nearest(e.clientX));
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setShown(pinned);
          }}
          onClick={(e) => {
            const idx = nearest(e.clientX);
            setPinned(idx);
            setShown(idx);
          }}
        >
          {/* Travelling gradient lens */}
          <motion.div
            className="pointer-events-none absolute inset-y-0 left-0 z-[1] flex justify-center"
            style={{ width: `calc(100% / ${data.length})` }}
            animate={{ x: `${activeIdx * 100}%` }}
            transition={{ duration: 0.5, ease: EXPO }}
            aria-hidden="true"
          >
            <span className="relative h-full w-[min(28px,68%)] overflow-hidden rounded-full">
              <motion.span
                className="cb-lens absolute inset-0 rounded-full"
                animate={{ y: `${fillY(active.value, maxVal)}%` }}
                transition={{ duration: 0.55, ease: EXPO }}
              >
                <span className="absolute left-1/2 top-[6px] -ml-[4px] h-2 w-2 rounded-full bg-white shadow-[0_0_0_3px_rgba(255,255,255,.3)]" />
              </motion.span>
            </span>
          </motion.div>

          {data.map((d, i) => (
            <button
              key={d.label}
              type="button"
              tabIndex={i === pinned ? 0 : -1}
              aria-label={`${d.label}: ${primaryLabel} ${formatValue(d.value)}, ${secondaryLabel} ${formatValue(d.secondary)}`}
              onFocus={() => setShown(i)}
              onBlur={() => setShown(pinned)}
              onKeyDown={(e) => {
                const n =
                  e.key === 'ArrowRight'
                    ? i + 1
                    : e.key === 'ArrowLeft'
                      ? i - 1
                      : -1;
                if (n < 0 || n >= data.length) return;
                e.preventDefault();
                setPinned(n);
                setShown(n);
              }}
              className="relative flex h-full cursor-pointer justify-center rounded-lg focus-visible:outline-offset-[-2px]"
            >
              <span className="relative h-full w-[min(28px,68%)] overflow-hidden rounded-full">
                <motion.span
                  className="cb-hatch absolute inset-0 rounded-full"
                  initial={{ y: '100%' }}
                  animate={{ y: `${fillY(d.value, maxVal)}%` }}
                  transition={{ duration: 0.85, ease: EXPO, delay: 0.1 + i * 0.04 }}
                />
              </span>
              <span
                className={`absolute -bottom-5 text-[10.5px] transition-colors ${
                  i === activeIdx ? 'font-semibold text-[var(--cb-text)]' : 'cb-faint'
                }`}
              >
                {d.label}
              </span>
            </button>
          ))}

          {/* Floating tooltip riding with lens */}
          <motion.div
            className="pointer-events-none absolute left-0 top-0 z-[3]"
            style={{ width: `calc(100% / ${data.length})` }}
            animate={{ x: `${activeIdx * 100}%`, y: tipY }}
            transition={{ duration: 0.5, ease: EXPO }}
            aria-hidden="true"
          >
            <motion.div
              className="cb-tip absolute left-1/2 top-0 min-w-[148px] rounded-xl px-2.5 py-2 text-[11px]"
              animate={{
                x: `-${data.length <= 1 ? 50 : 12 + (activeIdx / (data.length - 1)) * 76}%`,
              }}
              transition={{ duration: 0.5, ease: EXPO }}
            >
              <p className="mb-1 font-semibold">{active.label}</p>
              <dl className="grid gap-0.5 tabular-nums">
                <div className="flex justify-between gap-3">
                  <dt className="opacity-70">{primaryLabel}</dt>
                  <dd className="font-semibold">{formatValue(active.value)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="opacity-70">{secondaryLabel}</dt>
                  <dd className="font-semibold">{formatValue(active.secondary)}</dd>
                </div>
                {pctDiff !== null && (
                  <div className="flex justify-between gap-3">
                    <dt className="opacity-70">vs budget</dt>
                    <dd className={`font-semibold ${pctDiff <= 0 ? 'is-up' : 'is-down'}`}>
                      {pctDiff >= 0 ? '+' : '−'}
                      {Math.abs(pctDiff).toFixed(0)}%
                    </dd>
                  </div>
                )}
              </dl>
            </motion.div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export interface CorbelDonutPart {
  label: string;
  value: number;
  formatted: string;
}

const GAP = 1.6;
export function CorbelDonut({
  parts,
  ariaLabel,
}: {
  parts: CorbelDonutPart[];
  ariaLabel: string;
}) {
  const [focus, setFocus] = useState(-1);
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (parts.length === 0 || total <= 0) return null;

  let acc = 0;
  const segs = parts.slice(0, 5).map((p) => {
    const start = acc;
    const len = (p.value / total) * 100;
    acc += len;
    return { ...p, start, len };
  });
  const big = segs.reduce((b, s, j) => (s.value > (segs[b]?.value ?? 0) ? j : b), 0);
  const active = segs[focus < 0 ? big : focus] ?? segs[0]!;

  return (
    <div className="grid flex-1 grid-cols-1 items-center gap-4 @[360px]:grid-cols-[minmax(0,1fr)_148px]">
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {segs.map((part, i) => (
          <li key={part.label}>
            <button
              type="button"
              aria-pressed={focus === i}
              onPointerEnter={() => setFocus(i)}
              onPointerLeave={() => setFocus(-1)}
              onFocus={() => setFocus(i)}
              onBlur={() => setFocus(-1)}
              onClick={() => setFocus((f) => (f === i ? -1 : i))}
              className={`-ml-2 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left transition-opacity hover:bg-[var(--cb-well)] ${
                focus >= 0 && focus !== i ? 'opacity-40' : ''
              }`}
            >
              <i
                className="h-2.5 w-2.5 flex-none rounded-[3px]"
                style={{ background: `var(--cb-c${(i % 5) + 1})` }}
              />
              <span className="cb-muted min-w-0 flex-1 truncate text-xs">{part.label}</span>
              <b className="shrink-0 text-xs font-semibold tabular-nums">{part.formatted}</b>
            </button>
          </li>
        ))}
      </ul>
      <div className="relative mx-auto aspect-square w-[144px] @[360px]:mx-0">
        <svg viewBox="0 0 160 160" className="block h-full w-full overflow-visible" role="img" aria-label={ariaLabel}>
          <circle cx="80" cy="80" r="62" fill="none" stroke="var(--cb-well)" strokeWidth={20} />
          {segs.map((s, i) => (
            <motion.circle
              key={s.label}
              cx="80"
              cy="80"
              r="62"
              fill="none"
              strokeWidth={20}
              stroke={`var(--cb-c${(i % 5) + 1})`}
              className="cursor-pointer"
              onPointerEnter={() => setFocus(i)}
              onPointerLeave={() => setFocus(-1)}
              initial={{ pathLength: 0, rotate: -90 }}
              animate={{
                pathLength: Math.max(0, s.len - GAP) / 100,
                rotate: -90 + (s.start + GAP / 2) * 3.6,
                opacity: focus < 0 || focus === i ? 1 : 0.32,
                scale: focus === i ? 1.05 : 1,
              }}
              transition={{
                pathLength: { duration: 1, ease: IN_OUT, delay: 0.15 + i * 0.12 },
                rotate: { duration: 1, ease: IN_OUT, delay: 0.15 + i * 0.12 },
                default: { duration: 0.35, ease: CALM },
              }}
              style={{ originX: '50%', originY: '50%' }}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <b className="text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
            {Math.round((active.value / total) * 100)}%
          </b>
          <small className="cb-faint mt-1 max-w-[78px] truncate text-[10px]">{active.label}</small>
        </div>
      </div>
    </div>
  );
}

const HEAT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HEAT_PARTS = ['12–8a', '8a–12p', '12–4p', '4p–12a'];

export function CorbelActivityHeat({ timestamps }: { timestamps: string[] }) {
  const [hot, setHot] = useState<{ r: number; c: number } | null>(null);
  const grid = Array.from({ length: 4 }, () => Array<number>(7).fill(0));
  for (const ts of timestamps) {
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) continue;
    const day = (dt.getDay() + 6) % 7; // Mon = 0 .. Sun = 6
    const h = dt.getHours();
    const part = h < 8 ? 0 : h < 12 ? 1 : h < 16 ? 2 : 3;
    grid[part]![day] = (grid[part]![day] ?? 0) + 1;
  }
  const max = Math.max(...grid.flat(), 0);
  if (max === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
        Activity heatmap populates from real audit events.
      </div>
    );
  }
  const level = (v: number) => (v <= 0 ? 0 : Math.max(1, Math.ceil((v / max) * 4)));
  const hotCount = hot ? (grid[hot.r]?.[hot.c] ?? 0) : 0;

  return (
    <div className="flex flex-1 flex-col justify-between gap-2">
      <div
        className="grid grid-cols-[44px_repeat(7,minmax(0,1fr))] items-center gap-[5px]"
        role="img"
        aria-label="Recent audit activity by weekday and time of day"
        onPointerLeave={() => setHot(null)}
      >
        <span />
        {HEAT_DAYS.map((d) => (
          <span key={d} className="cb-faint text-center text-[10px]">
            {d}
          </span>
        ))}
        {grid.map((row, r) => (
          <div key={HEAT_PARTS[r]} className="contents">
            <span className="cb-faint whitespace-nowrap text-[10px]">{HEAT_PARTS[r]}</span>
            {row.map((v, c) => (
              <motion.span
                key={c}
                onPointerEnter={() => setHot({ r, c })}
                title={`${HEAT_DAYS[c]} ${HEAT_PARTS[r]} · ${v} events`}
                className="block h-6 rounded-[7px]"
                style={{
                  background: `var(--cb-heat-${level(v)})`,
                  boxShadow:
                    hot?.r === r && hot?.c === c
                      ? '0 0 0 2px var(--cb-surface), 0 0 0 3px var(--cb-primary)'
                      : undefined,
                }}
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.45, ease: BACK, delay: 0.05 + (r * 7 + c) * 0.015 }}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between text-[10.5px] cb-faint">
        <span>
          {hot
            ? `${HEAT_DAYS[hot.c]}, ${HEAT_PARTS[hot.r]}: ${hotCount} event${hotCount === 1 ? '' : 's'}`
            : `${timestamps.length} recent audit event${timestamps.length === 1 ? '' : 's'}`}
        </span>
        <span className="flex items-center gap-1" aria-hidden="true">
          <span>0</span>
          {[0, 1, 2, 3, 4].map((l) => (
            <i
              key={l}
              className="h-2.5 w-2.5 rounded-[3px]"
              style={{ background: `var(--cb-heat-${l})` }}
            />
          ))}
          <span>{max}</span>
        </span>
      </div>
    </div>
  );
}

export function CorbelPalettePicker({
  value,
  onChange,
}: {
  value: CorbelPalette;
  onChange: (p: CorbelPalette) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (i: number) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const d =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + CORBEL_PALETTE_OPTIONS.length) % CORBEL_PALETTE_OPTIONS.length;
    const opt = CORBEL_PALETTE_OPTIONS[n];
    if (!opt) return;
    onChange(opt.id);
    refs.current[n]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label="Color palette"
      className="grid w-full grid-cols-2 gap-2 sm:w-auto sm:grid-cols-4"
    >
      {CORBEL_PALETTE_OPTIONS.map((p, i) => {
        const on = p.id === value;
        return (
          <button
            key={p.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(p.id)}
            onKeyDown={onKey(i)}
            className={`relative flex cursor-pointer items-center gap-2.5 rounded-[14px] p-2 pr-3 text-[13px] font-semibold transition-[background-color,box-shadow] duration-200 ${
              on
                ? 'bg-[var(--cb-glass-3)] text-[var(--cb-text)] shadow-[inset_0_0_0_1.5px_var(--cb-text)]'
                : 'bg-[var(--cb-glass-2)] text-[var(--cb-muted)] shadow-[inset_0_0_0_1px_var(--cb-line-2)] hover:bg-[var(--cb-glass-3)] hover:text-[var(--cb-text)]'
            }`}
          >
            <span
              aria-hidden="true"
              className="grid h-7 w-7 flex-none grid-cols-2 overflow-hidden rounded-[9px] shadow-[inset_0_0_0_1px_rgba(0,0,0,.1)]"
            >
              {p.sw.map((c) => (
                <i key={c} style={{ background: c }} />
              ))}
            </span>
            <span>{p.label}</span>
            <AnimatePresence initial={false}>
              {on && (
                <motion.span
                  aria-hidden="true"
                  className="ml-auto grid h-[18px] w-[18px] place-items-center rounded-full bg-[var(--cb-pill)] text-[var(--cb-on-pill)]"
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.7 }}
                  transition={{ duration: 0.25, ease: CALM }}
                >
                  <Check size={11} strokeWidth={3} />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        );
      })}
    </div>
  );
}

export function CorbelStatusDot({
  tone,
  label,
  pulse = false,
}: {
  tone: 'ok' | 'warn' | 'err' | 'info';
  label: string;
  pulse?: boolean;
}) {
  const color =
    tone === 'err'
      ? 'var(--cb-down)'
      : tone === 'warn'
        ? 'var(--cb-warn)'
        : tone === 'info'
          ? 'var(--cb-primary)'
          : 'var(--cb-up)';
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium">
      <span
        className={`relative inline-block h-2 w-2 rounded-full ${pulse ? 'cb-ping' : ''}`}
        style={{ background: color, color }}
        aria-hidden="true"
      />
      <span>{label}</span>
    </span>
  );
}

export function CorbelSectionHeader({
  title,
  tooltip,
  meta,
}: {
  title: string;
  tooltip?: string;
  meta?: ReactNode;
}) {
  return (
    <header className="flex min-h-6 items-center justify-between gap-2 leading-none">
      <h3 className="flex min-w-0 items-center gap-1.5 truncate text-[13px] font-semibold">
        <span className="truncate">{title}</span>
        {tooltip && <CorbelInfoDot text={tooltip} />}
      </h3>
      {meta && <span className="shrink-0 text-xs cb-faint">{meta}</span>}
    </header>
  );
}
