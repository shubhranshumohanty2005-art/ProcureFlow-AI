import { lazy, Suspense, useEffect, useState } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const LazyPortalFieldCollection = lazy(() =>
  import('@/vendor/threeui/PortalFieldCollection').then((module) => ({
    default: module.PortalFieldCollection,
  })),
);

function readPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function FlowFieldBackdrop() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    readPrefersReducedMotion,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    setPrefersReducedMotion(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  if (prefersReducedMotion) {
    return (
      <div
        aria-hidden="true"
        data-testid="flow-field-static-bg"
        className="pointer-events-none fixed inset-0 z-0 bg-[#0a0a0a]"
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      data-testid="flow-field-backdrop"
      className="pointer-events-none fixed inset-0 z-0 select-none bg-[#0a0a0a]"
    >
      <Suspense fallback={<div className="h-full w-full bg-[#0a0a0a]" />}>
        <LazyPortalFieldCollection
          variant="flow-field"
          mode="dark"
          speed={1}
          size={1}
          length={1}
          density={1}
          opacity={1}
          hue={0}
          saturation={1}
          brightness={1}
        />
      </Suspense>
    </div>
  );
}
