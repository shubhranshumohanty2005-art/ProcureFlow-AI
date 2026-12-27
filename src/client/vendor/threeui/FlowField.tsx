/*
 * Vendored from @designcodeio/threeui v1.2.0 (https://github.com/MengTo/threeui)
 * MIT License — Copyright (c) 2026 Meng To. See ./LICENSE.
 *
 * Scoped to the "flow-field" effect (NeuformBatchEffects.tsx + flow-field.html).
 * Additions for host-overlay integration (do not alter the flow-field renderer logic):
 *   1. Forwards parent pointer position via postMessage ("threeui-pointer") into the
 *      sandboxed iframe as synthetic mousemove/mouseleave events so mouse repel keeps
 *      working behind interactive content.
 *   2. Pauses/resumes requestAnimationFrame and virtual clock when the tab is hidden
 *      (via both iframe visibilitychange and host "threeui-pause" postMessage).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import flowFieldSource from './sources/flow-field.html?raw';

type FocusRole = 'background' | 'ui';
type NeuformMode = 'dark' | 'light';
type NeuformModePreference = NeuformMode | 'auto';

type FocusTarget = {
  selector: string;
  role: FocusRole;
  width?: string;
};

type BakeKnobs = {
  variant: string;
  size: number;
  gap: number;
  length: number;
  density: number;
  strokeWidth: number;
  mode: NeuformMode;
};

type EffectDefinition = {
  title: string;
  source: string;
  background: string | ((mode: NeuformMode) => string);
  defaultMode?: NeuformModePreference;
  supportsMode?: boolean;
  targets: readonly FocusTarget[];
  focusCss?: string;
  patch?: (source: string, knobs: BakeKnobs) => string;
};

export type NeuformBatchEffectProps = {
  variant?: string;
  mode?: NeuformModePreference;
  speed?: number;
  size?: number;
  gap?: number;
  length?: number;
  density?: number;
  strokeWidth?: number;
  opacity?: number;
  hue?: number;
  saturation?: number;
  brightness?: number;
  className?: string;
  style?: CSSProperties;
};

export const NEUFORM_BATCH_DEFAULTS = {
  mode: 'dark' as NeuformMode,
  speed: 1,
  size: 1,
  gap: 2,
  length: 1,
  density: 1,
  strokeWidth: 1,
  opacity: 1,
  hue: 0,
  saturation: 1,
  brightness: 1,
} as const;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function scaleCount(base: number, density: number, minimum = 1) {
  return Math.max(minimum, Math.round(base * density));
}

function resolveMode(
  mode: NeuformMode | number | string | undefined,
  fallback: NeuformMode = 'dark',
): NeuformMode {
  if (mode === undefined || mode === null) return fallback;
  if (mode === 'light' || mode === 1 || mode === '1') return 'light';
  return 'dark';
}

function readAutomaticMode(): NeuformMode {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 'dark';
  const root = document.documentElement;
  const declared = root.dataset.scheme ?? root.dataset.theme;
  if (declared === 'light' || declared === 'dark') return declared;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function useAutomaticMode(enabled: boolean) {
  const [mode, setMode] = useState<NeuformMode>(readAutomaticMode);

  useEffect(() => {
    if (!enabled || typeof document === 'undefined' || typeof window === 'undefined') {
      return undefined;
    }
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setMode(readAutomaticMode());
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-scheme', 'data-theme'] });
    media.addEventListener('change', update);
    update();
    return () => {
      observer.disconnect();
      media.removeEventListener('change', update);
    };
  }, [enabled]);

  return mode;
}

function resolveBackground(background: EffectDefinition['background'], mode: NeuformMode) {
  return typeof background === 'function' ? background(mode) : background;
}

const FLOW_FIELD_DEFINITION: EffectDefinition = {
  title: 'Flow Field',
  source: flowFieldSource,
  background: '#0a0a0a',
  targets: [{ selector: '#canvas', role: 'background' }],
  patch(source, { size, length, density }) {
    return source
      .replace(
        /<script defer src="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^>]*><\/script>/,
        '',
      )
      .replace(
        'const PARTICLE_COUNT = 2500;',
        `const PARTICLE_COUNT = ${scaleCount(2500, density, 300)};`,
      )
      .replace(
        'let NOISE_SCALE = 0.0025;',
        `let NOISE_SCALE = ${Number((0.0025 / length).toFixed(6))};`,
      )
      .replace(
        'time += 0.0008;',
        'time += 0.0008 * ((window.__SF_CONTROLS&&window.__SF_CONTROLS.speed)||0);',
      )
      .replace(
        'let vx = Math.cos(angle) * p.speed * SPEED;',
        'let vx = Math.cos(angle) * p.speed * SPEED * ((window.__SF_CONTROLS&&window.__SF_CONTROLS.speed)||0);',
      )
      .replace(
        'let vy = Math.sin(angle) * p.speed * SPEED;',
        'let vy = Math.sin(angle) * p.speed * SPEED * ((window.__SF_CONTROLS&&window.__SF_CONTROLS.speed)||0);',
      )
      .replace('ctx.lineWidth = p.size;', `ctx.lineWidth = p.size * ${Number(size.toFixed(3))};`);
  },
};

// eslint-disable-next-line react-refresh/only-export-components
export function buildFlowFieldDocument(
  knobs: BakeKnobs & {
    speed: number;
    opacity: number;
  },
) {
  const mode = knobs.mode;
  const background = resolveBackground(FLOW_FIELD_DEFINITION.background, mode);
  const targetJson = JSON.stringify(FLOW_FIELD_DEFINITION.targets).replace(/</g, '\\u003c');
  const controlsJson = JSON.stringify({
    mode,
    speed: knobs.speed,
    size: knobs.size,
    gap: knobs.gap,
    length: knobs.length,
    density: knobs.density,
    strokeWidth: knobs.strokeWidth,
    opacity: knobs.opacity,
  }).replace(/</g, '\\u003c');
  const patchedSource = FLOW_FIELD_DEFINITION.patch
    ? FLOW_FIELD_DEFINITION.patch(FLOW_FIELD_DEFINITION.source, {
        variant: knobs.variant,
        size: knobs.size,
        gap: knobs.gap,
        length: knobs.length,
        density: knobs.density,
        strokeWidth: knobs.strokeWidth,
        mode,
      })
    : FLOW_FIELD_DEFINITION.source;
  const focusStyle = `<style data-threeui-focus>
html, body { width: 100% !important; height: 100% !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; background: ${background} !important; }
body { position: relative !important; display: flex !important; align-items: center !important; justify-content: center !important; }
body > * { visibility: hidden !important; }
body[data-threeui-ready] > [data-threeui-role] { visibility: visible !important; }
[data-threeui-residual] { display: none !important; }
[data-threeui-role="background"] { position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; z-index: 0 !important; opacity: 1 !important; pointer-events: none !important; }
[data-threeui-role="ui"] { position: relative !important; z-index: 1 !important; width: min(calc(100% - 32px), var(--threeui-target-width, 1040px)) !important; max-width: none !important; max-height: calc(100% - 32px) !important; margin: auto !important; overflow: auto !important; opacity: 1 !important; transform: none !important; filter: none !important; flex: none !important; box-sizing: border-box !important; }
${FLOW_FIELD_DEFINITION.focusCss ?? ''}
</style>`;
  const controlScript = `<script data-threeui-controls>
(function () {
  var controls = ${controlsJson};
  window.__SF_CONTROLS = controls;
  var origin = performance.now();
  var virtual = 0;
  var last = origin;
  var performanceNow = performance.now.bind(performance);
  var dateNow = Date.now.bind(Date);
  var dateOrigin = dateNow();
  var paused = Boolean(document.hidden);
  var pendingRafs = [];
  performance.now = function () {
    var real = performanceNow();
    if (!paused) {
      virtual += (real - last) * (controls.speed || 1);
    }
    last = real;
    return origin + virtual;
  };
  Date.now = function () {
    return dateOrigin + (performance.now() - origin);
  };
  var raf = window.requestAnimationFrame.bind(window);
  var nextHandle = 1;
  var handleMap = Object.create(null);
  function scheduleCallback(callback) {
    var id = nextHandle++;
    if (paused) {
      pendingRafs.push({ id: id, cb: callback });
      return id;
    }
    handleMap[id] = raf(function () {
      delete handleMap[id];
      if (paused) {
        pendingRafs.push({ id: id, cb: callback });
        return;
      }
      callback(performance.now());
    });
    return id;
  }
  window.requestAnimationFrame = scheduleCallback;
  function setPaused(nextPaused) {
    var target = Boolean(nextPaused);
    if (target === paused) return;
    paused = target;
    last = performanceNow();
    if (!paused && pendingRafs.length) {
      var queued = pendingRafs.splice(0, pendingRafs.length);
      queued.forEach(function (entry) {
        handleMap[entry.id] = raf(function () {
          delete handleMap[entry.id];
          if (paused) {
            pendingRafs.push(entry);
            return;
          }
          entry.cb(performance.now());
        });
      });
    }
  }
  document.addEventListener('visibilitychange', function () {
    setPaused(document.hidden);
  });
  function applyVisual() {
    var opacity = controls.opacity == null ? 1 : controls.opacity;
    var size = controls.size == null ? 1 : controls.size;
    Array.prototype.forEach.call(document.querySelectorAll('[data-threeui-role]'), function (element) {
      element.style.opacity = String(opacity);
      if (element.getAttribute('data-threeui-role') === 'ui') {
        element.style.transform = 'scale(' + size + ')';
        element.style.transformOrigin = 'center center';
      }
    });
  }
  window.addEventListener('message', function (event) {
    if (!event.data) return;
    if (event.data.type === 'threeui-controls') {
      var next = event.data.controls || {};
      Object.keys(next).forEach(function (key) { controls[key] = next[key]; });
      applyVisual();
    } else if (event.data.type === 'threeui-pointer') {
      if (event.data.active) {
        window.dispatchEvent(new MouseEvent('mousemove', {
          clientX: event.data.clientX,
          clientY: event.data.clientY,
        }));
      } else {
        window.dispatchEvent(new MouseEvent('mouseleave'));
      }
    } else if (event.data.type === 'threeui-pause') {
      setPaused(event.data.paused);
    }
  });
  window.__SF_APPLY_CONTROLS = applyVisual;
})();
</script>`;
  const focusScript = `<script data-threeui-focus>
(function () {
  var isolated = false;
  function isolate() {
    if (isolated) return;
    var specs = ${targetJson};
    var roots = [];
    specs.forEach(function (spec) {
      var element = document.querySelector(spec.selector);
      if (!element) return;
      element.setAttribute('data-threeui-role', spec.role);
      if (spec.width) element.style.setProperty('--threeui-target-width', spec.width);
      if (!roots.some(function (root) { return root.contains(element); })) roots.push(element);
    });
    if (!roots.length) return;
    isolated = true;
    roots.forEach(function (root) { document.body.appendChild(root); });
    Array.from(document.body.children).forEach(function (element) {
      if (roots.indexOf(element) !== -1) return;
      element.setAttribute('data-threeui-residual', '');
      element.setAttribute('aria-hidden', 'true');
      if ('inert' in element) element.inert = true;
    });
    document.body.setAttribute('data-threeui-ready', '');
    if (window.__SF_APPLY_CONTROLS) window.__SF_APPLY_CONTROLS();
    requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
  }
  function scheduleIsolation() { setTimeout(isolate, 100); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleIsolation, { once: true });
  else scheduleIsolation();
  window.addEventListener('load', isolate, { once: true });
})();
</script>`;
  return patchedSource
    .replace(/<head([^>]*)>/i, `<head$1>${controlScript}${focusStyle}`)
    .replace(/<\/body>/i, `${focusScript}</body>`);
}

export function FlowField({
  variant = 'cube',
  mode,
  speed = NEUFORM_BATCH_DEFAULTS.speed,
  size = NEUFORM_BATCH_DEFAULTS.size,
  gap = NEUFORM_BATCH_DEFAULTS.gap,
  length = NEUFORM_BATCH_DEFAULTS.length,
  density = NEUFORM_BATCH_DEFAULTS.density,
  strokeWidth = NEUFORM_BATCH_DEFAULTS.strokeWidth,
  opacity = NEUFORM_BATCH_DEFAULTS.opacity,
  hue = NEUFORM_BATCH_DEFAULTS.hue,
  saturation = NEUFORM_BATCH_DEFAULTS.saturation,
  brightness = NEUFORM_BATCH_DEFAULTS.brightness,
  className,
  style,
}: NeuformBatchEffectProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const requestedMode = mode ?? FLOW_FIELD_DEFINITION.defaultMode ?? NEUFORM_BATCH_DEFAULTS.mode;
  const automaticMode = useAutomaticMode(requestedMode === 'auto');
  const resolvedMode =
    requestedMode === 'auto'
      ? automaticMode
      : resolveMode(requestedMode, NEUFORM_BATCH_DEFAULTS.mode);
  const background = resolveBackground(FLOW_FIELD_DEFINITION.background, resolvedMode);
  const safeSpeed = clamp(speed, 0, 3);
  const safeSize = clamp(size, 0.05, 200);
  const safeGap = clamp(gap, 0, 64);
  const safeLength = clamp(length, 0.35, 2.5);
  const safeDensity = clamp(density, 0.25, 2.5);
  const safeStrokeWidth = clamp(strokeWidth, 0.25, 8);
  const safeOpacity = clamp(opacity, 0.05, 1);
  const safeHue = clamp(hue, -180, 180);
  const safeSaturation = clamp(saturation, 0, 2);
  const safeBrightness = clamp(brightness, 0.35, 1.65);

  const source = useMemo(
    () =>
      buildFlowFieldDocument({
        variant,
        mode: resolvedMode,
        speed: NEUFORM_BATCH_DEFAULTS.speed,
        size: safeSize,
        gap: safeGap,
        length: safeLength,
        density: safeDensity,
        strokeWidth: safeStrokeWidth,
        opacity: NEUFORM_BATCH_DEFAULTS.opacity,
      }),
    [resolvedMode, safeDensity, safeGap, safeLength, safeSize, safeStrokeWidth, variant],
  );

  // Sync live control values into the iframe.
  useEffect(() => {
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    frame.postMessage(
      {
        type: 'threeui-controls',
        controls: {
          mode: resolvedMode,
          speed: safeSpeed,
          size: safeSize,
          gap: safeGap,
          length: safeLength,
          density: safeDensity,
          strokeWidth: safeStrokeWidth,
          opacity: safeOpacity,
        },
      },
      '*',
    );
  }, [
    resolvedMode,
    safeDensity,
    safeGap,
    safeLength,
    safeOpacity,
    safeSize,
    safeSpeed,
    safeStrokeWidth,
    source,
  ]);

  // Forward parent pointer position into the sandboxed iframe (throttled per frame)
  // so the mouse repel effect continues working behind interactive UI layers.
  useEffect(() => {
    let rafId = 0;
    let pending: { clientX: number; clientY: number; active: boolean } | null = null;

    const flush = () => {
      rafId = 0;
      const frame = iframeRef.current?.contentWindow;
      if (!frame || !pending) return;
      const rect = iframeRef.current?.getBoundingClientRect();
      if (!rect) return;
      frame.postMessage(
        {
          type: 'threeui-pointer',
          clientX: pending.clientX - rect.left,
          clientY: pending.clientY - rect.top,
          active: pending.active,
        },
        '*',
      );
      pending = null;
    };

    const schedule = (next: { clientX: number; clientY: number; active: boolean }) => {
      pending = next;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onPointerMove = (e: PointerEvent) => {
      schedule({ clientX: e.clientX, clientY: e.clientY, active: true });
    };
    const onPointerLeave = () => {
      schedule({ clientX: -9999, clientY: -9999, active: false });
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('blur', onPointerLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
    };
  }, []);

  // Forward tab visibility state into the iframe to reliably pause rAF when hidden.
  useEffect(() => {
    const syncVisibility = () => {
      const frame = iframeRef.current?.contentWindow;
      if (!frame) return;
      frame.postMessage({ type: 'threeui-pause', paused: document.hidden }, '*');
    };
    document.addEventListener('visibilitychange', syncVisibility);
    syncVisibility();
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, [source]);

  const syncIframeState = () => {
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    frame.postMessage(
      {
        type: 'threeui-controls',
        controls: {
          mode: resolvedMode,
          speed: safeSpeed,
          size: safeSize,
          gap: safeGap,
          length: safeLength,
          density: safeDensity,
          strokeWidth: safeStrokeWidth,
          opacity: safeOpacity,
        },
      },
      '*',
    );
    frame.postMessage({ type: 'threeui-pause', paused: document.hidden }, '*');
  };

  const filter =
    safeHue === 0 && safeSaturation === 1 && safeBrightness === 1
      ? undefined
      : `hue-rotate(${safeHue}deg) saturate(${safeSaturation}) brightness(${safeBrightness})`;

  return (
    <iframe
      ref={iframeRef}
      className={className}
      title={FLOW_FIELD_DEFINITION.title}
      srcDoc={source}
      sandbox="allow-scripts"
      loading="eager"
      aria-hidden="true"
      tabIndex={-1}
      onLoad={syncIframeState}
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        border: 0,
        background,
        filter,
        pointerEvents: 'none',
        ...style,
      }}
    />
  );
}
