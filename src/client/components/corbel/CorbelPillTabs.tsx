import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'framer-motion';

const IN_OUT: [number, number, number, number] = [0.65, 0, 0.35, 1];
const SETTLE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export interface CorbelPillItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  trail?: ReactNode;
  attrs?: ButtonHTMLAttributes<HTMLButtonElement>;
  current?: boolean;
  sr?: string;
}

/**
 * Exact Corbel sliding/stretching clipped pill tab bar.
 * Its two edges travel independently toward the selected tab so the label
 * flips colour cleanly right at the pill's edge.
 */
export function CorbelPillTabs<T extends string>({
  items,
  value,
  onSelect,
  label,
  variant,
}: {
  items: CorbelPillItem<T>[];
  value: T | null;
  onSelect: (v: T) => void;
  label: string;
  variant: 'ink' | 'glass';
}) {
  const track = useRef<HTMLDivElement>(null);
  const l = useMotionValue(0);
  const r = useMotionValue(0);
  const t = useMotionValue(0);
  const b = useMotionValue(0);
  const op = useMotionValue(0);
  const clip = useTransform(
    [l, r, t, b],
    ([a, c, d, e]) => `inset(${d}px ${c}px ${e}px ${a}px round 999px)`,
  );
  const prev = useRef<[number, number] | null>(null);
  const reduce = useReducedMotion();

  const place = useCallback(
    (animated: boolean) => {
      const box = track.current;
      if (!box) return;
      const el = value
        ? box.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`)
        : null;
      if (!el || !el.offsetWidth) {
        animate(op, 0, { duration: 0.18 });
        prev.current = null;
        return;
      }
      const W = box.scrollWidth;
      const H = box.offsetHeight;
      const L0 = el.offsetLeft;
      const R0 = W - (el.offsetLeft + el.offsetWidth);
      t.set(el.offsetTop);
      b.set(H - (el.offsetTop + el.offsetHeight));
      const p = prev.current;
      prev.current = [L0, R0];
      if (!animated || reduce || !p) {
        l.set(L0);
        r.set(R0);
        animate(op, 1, { duration: p || !animated ? 0 : 0.2 });
        return;
      }
      animate(op, 1, { duration: 0.18 });
      const right = L0 > p[0];
      animate(l, L0, {
        duration: right ? 0.52 : 0.34,
        ease: right ? IN_OUT : SETTLE,
      });
      animate(r, R0, {
        duration: right ? 0.34 : 0.52,
        ease: right ? SETTLE : IN_OUT,
      });
    },
    [value, reduce, l, r, t, b, op],
  );

  useLayoutEffect(() => {
    place(true);
  }, [place]);

  useEffect(() => {
    const box = track.current;
    if (!box) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    return () => ro.disconnect();
  }, [place]);

  const ink = variant === 'ink';
  const labelRow = (copy: boolean) =>
    items.map((it) => {
      const on = it.id === value;
      const inner = (
        <>
          {it.label}
          {it.count !== undefined && it.count > 0 ? (
            <span
              className={`min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-4 tabular-nums ${
                copy
                  ? ink
                    ? 'bg-white/20 dark:bg-black/15'
                    : 'cb-well'
                  : 'cb-well'
              }`}
            >
              {it.count}
            </span>
          ) : null}
          {it.trail}
          {!copy && it.sr ? <span className="sr-only">{it.sr}</span> : null}
        </>
      );
      const cls = `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-semibold ${
        ink ? 'px-4 py-2 text-[13px]' : 'px-3.5 py-1.5 text-[12.5px]'
      }`;
      return copy ? (
        <span key={it.id} className={cls}>
          {inner}
        </span>
      ) : (
        <button
          key={it.id}
          type="button"
          data-tab={it.id}
          aria-current={(it.current ?? on) ? 'page' : undefined}
          {...it.attrs}
          onClick={() => onSelect(it.id)}
          className={`${cls} relative z-[1] cursor-pointer transition-colors ${
            ink
              ? on
                ? ''
                : 'text-[var(--cb-text)] hover:bg-[var(--cb-well)]'
              : on
                ? ''
                : 'cb-muted hover:text-[var(--cb-text)]'
          }`}
        >
          {inner}
        </button>
      );
    });

  return (
    <nav
      aria-label={label}
      className={`cb-noscroll min-w-0 max-w-full overflow-x-auto rounded-full ${
        ink
          ? 'bg-[var(--cb-glass)] shadow-[inset_0_0_0_1px_var(--cb-rim)] backdrop-blur-md'
          : 'bg-[var(--cb-glass)] shadow-[inset_0_0_0_1px_var(--cb-rim),var(--cb-shadow)] backdrop-blur-md'
      }`}
    >
      <div ref={track} className="relative flex w-max gap-0.5 p-1">
        {labelRow(false)}
        <motion.span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-[2] flex gap-0.5 p-1 ${
            ink
              ? 'bg-[var(--cb-pill)] text-[var(--cb-on-pill)]'
              : 'bg-[var(--cb-glass-3)] text-[var(--cb-text)] dark:bg-white/15'
          }`}
          style={{ clipPath: clip, opacity: op }}
        >
          {labelRow(true)}
        </motion.span>
      </div>
    </nav>
  );
}
