import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight, Sparkles } from 'lucide-react';
import { useAuth } from '@/app/AuthProvider';
import { STORY_CHAPTERS } from './chapters';
import { LandingFeaturesSection } from './LandingFeaturesSection';
import { LandingStaticFallback } from './LandingStaticFallback';

const LazyLanding3DScene = React.lazy(() => import('./Landing3DScene'));

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function probeWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function upsertMetaTag(attr: 'name' | 'property', key: string, content: string) {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function LandingPage() {
  const { isAuthenticated } = useAuth();

  const storyWrapperRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<number>(0);
  const storyActiveRef = useRef<boolean>(true);

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [fallbackReason, setFallbackReason] = useState<'reduced-motion' | 'no-webgl' | null>(
    'reduced-motion',
  );
  const [sceneReady, setSceneReady] = useState<boolean>(false);

  // Set page metadata
  useEffect(() => {
    const title = 'ProcureFlow AI — From request to payment, with control';
    const description =
      'Open-source procure-to-pay platform covering purchase requests, approvals, quotes, purchase orders, goods receipts, AI-assisted 3-way invoice matching, anomaly checks, and payables.';
    document.title = title;
    upsertMetaTag('name', 'description', description);
    upsertMetaTag('property', 'og:title', title);
    upsertMetaTag('property', 'og:description', description);
    upsertMetaTag('property', 'og:type', 'website');
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', title);
    upsertMetaTag('name', 'twitter:description', description);
  }, []);

  // Decide dynamically between live lazy-loaded 3D WebGL scene and static fallback
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const hasWebGL = probeWebGL();

    const sync = () => {
      if (media.matches) {
        setFallbackReason('reduced-motion');
      } else if (!hasWebGL) {
        setFallbackReason('no-webgl');
      } else {
        setFallbackReason(null);
      }
      setSceneReady(true);
    };

    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const handleContextLost = useCallback(() => {
    setFallbackReason('no-webgl');
  }, []);

  // Pause 3D loop when scrolled past the 8-chapter story
  useEffect(() => {
    const el = storyWrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) storyActiveRef.current = entry.isIntersecting;
      },
      { rootMargin: '120px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fallbackReason]);

  // Continuous scroll-to-progress mapping without per-pixel React re-renders
  useEffect(() => {
    const updateScroll = () => {
      const wrapper = storyWrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const totalScrollable = Math.max(1, wrapper.offsetHeight - window.innerHeight);
      const raw = Math.min(1, Math.max(0, -rect.top / totalScrollable));
      const p = raw * (STORY_CHAPTERS.length - 1);
      progressRef.current = p;

      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${raw.toFixed(4)})`;
      }

      const nearest = Math.min(STORY_CHAPTERS.length - 1, Math.max(0, Math.round(p)));
      setActiveIndex((prev) => (prev === nearest ? prev : nearest));
    };

    updateScroll();
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', updateScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', updateScroll);
    };
  }, [fallbackReason]);

  const scrollToChapter = (chapterIndex: number) => {
    const target = document.getElementById(STORY_CHAPTERS[chapterIndex]?.id ?? 'chapter-request');
    if (target) {
      target.scrollIntoView({ behavior: fallbackReason ? 'auto' : 'smooth', block: 'start' });
    }
  };

  const show3D = sceneReady && fallbackReason === null;
  const activeChapter = STORY_CHAPTERS[activeIndex] ?? STORY_CHAPTERS[0]!;

  return (
    <div className="min-h-screen overflow-x-clip bg-[#09090b] text-[#f4efe8] selection:bg-[#d9a466]/30 selection:text-[#f8f2ea]">
      {/* Sticky Minimal Editorial Navbar */}
      <header className="fixed inset-x-0 top-0 z-50 border-b border-[#f4efe8]/10 bg-[#09090b]/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#d9a466]/40 bg-[#d9a466]/12 text-[#e5b57c]">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-[#f4efe8] sm:text-[15px]">
              ProcureFlow <span className="text-[#e5b57c]">AI</span>
            </span>
          </Link>

          <nav
            aria-label="Primary"
            className="flex items-center gap-3 text-xs font-medium text-[#b9b1a7] sm:gap-6"
          >
            <a
              href="#how-it-works"
              className="whitespace-nowrap transition-colors hover:text-[#f4efe8]"
            >
              How it works
            </a>
            <a
              href="#features"
              className="whitespace-nowrap transition-colors hover:text-[#f4efe8]"
            >
              Features
            </a>
            <Link
              to={isAuthenticated ? '/dashboard' : '/login'}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#d9a466]/45 bg-[#d9a466]/14 px-3.5 text-xs font-medium text-[#f4e2c9] transition-colors hover:bg-[#e5b57c] hover:text-[#110e0b] sm:px-4"
            >
              {isAuthenticated ? 'Open dashboard' : 'Sign in'}
              {isAuthenticated && <ArrowRight className="h-3.5 w-3.5" />}
            </Link>
          </nav>
        </div>
        {/* Hairline scroll progress indicator */}
        <div
          ref={progressBarRef}
          aria-hidden="true"
          className="h-[2px] w-full origin-left bg-gradient-to-r from-[#b87634] via-[#e5b57c] to-[#f5d6ac]"
          style={{ transform: 'scaleX(0)' }}
        />
      </header>

      <main>
        {show3D ? (
          /* Scroll-Driven 8-Chapter 3D Story */
          <div
            ref={storyWrapperRef}
            id="how-it-works"
            data-testid="landing-3d-story"
            className="relative"
          >
            {/* Sticky Full-Viewport 3D Stage */}
            <div className="sticky top-0 z-0 h-[100svh] w-full overflow-hidden bg-[#09090b]">
              {/* Subtle warm ambient vignette */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_68%_36%,rgba(217,164,102,0.14),transparent_48%),radial-gradient(circle_at_24%_72%,rgba(90,108,142,0.10),transparent_45%)]"
              />
              <Suspense
                fallback={
                  <div
                    aria-hidden="true"
                    className="h-full w-full bg-[radial-gradient(circle_at_50%_40%,rgba(217,164,102,0.12),transparent_52%),#09090b]"
                  />
                }
              >
                <LazyLanding3DScene
                  progressRef={progressRef}
                  activeRef={storyActiveRef}
                  onContextLost={handleContextLost}
                />
              </Suspense>

              {/* Soft readability scrim on mobile bottom and desktop edges */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-gradient-to-t from-[#09090b] via-[#09090b]/82 to-transparent md:hidden"
              />

              {/* Desktop Right-Edge Chapter Rail */}
              <aside
                aria-label="Story chapters"
                className="pointer-events-auto absolute right-5 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-end gap-2.5 lg:flex"
              >
                {STORY_CHAPTERS.map((ch) => {
                  const active = ch.index === activeIndex;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => scrollToChapter(ch.index)}
                      aria-label={`Jump to chapter ${ch.num}: ${ch.label}`}
                      aria-current={active ? 'step' : undefined}
                      className="group flex items-center gap-2.5 py-0.5 text-right cursor-pointer"
                    >
                      <span
                        className={`text-[10px] font-medium uppercase tracking-[0.18em] transition-opacity ${
                          active
                            ? 'text-[#e5b57c] opacity-100'
                            : 'text-[#8f877f] opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {ch.num} {ch.label}
                      </span>
                      <span
                        className={`block h-[2px] rounded-full transition-all ${
                          active
                            ? 'w-7 bg-[#e5b57c]'
                            : 'w-3 bg-[#f4efe8]/25 group-hover:w-5 group-hover:bg-[#f4efe8]/60'
                        }`}
                      />
                    </button>
                  );
                })}
              </aside>

              {/* Mobile Compact Chapter Bar */}
              <div className="pointer-events-auto absolute inset-x-4 bottom-4 z-30 flex items-center justify-between rounded-full border border-[#f4efe8]/12 bg-[#0d0c10]/85 px-4 py-2 text-[11px] backdrop-blur-md lg:hidden">
                <span className="uppercase tracking-[0.18em] text-[#e5b57c]">
                  {activeChapter.num} / 08 · {activeChapter.label}
                </span>
                <div className="flex items-center gap-1.5">
                  {STORY_CHAPTERS.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => scrollToChapter(ch.index)}
                      aria-label={`Chapter ${ch.num}: ${ch.label}`}
                      className={`h-1.5 rounded-full transition-all ${
                        ch.index === activeIndex ? 'w-4 bg-[#e5b57c]' : 'w-1.5 bg-[#f4efe8]/25'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* 8 Full-Viewport Chapters scrolling over the Sticky 3D Stage */}
            <div className="relative z-10 -mt-[100svh]">
              {STORY_CHAPTERS.map((chapter, idx) => {
                const isFirst = idx === 0;
                const alignClass =
                  chapter.align === 'left' ? 'md:mr-auto' : 'md:ml-auto';
                return (
                  <section
                    key={chapter.id}
                    id={chapter.id}
                    data-chapter={chapter.label.toLowerCase()}
                    className="flex min-h-[100svh] items-end px-4 pb-20 pt-20 sm:px-8 md:items-center md:pb-16 lg:px-14"
                  >
                    <div
                      className={`w-full max-w-lg ${alignClass} rounded-2xl border border-[#f4efe8]/10 bg-[#0c0b0e]/74 p-5 backdrop-blur-md md:border-transparent md:bg-transparent md:p-0 md:backdrop-blur-none lg:max-w-[33rem]`}
                    >
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium uppercase tracking-[0.22em] text-[#d9a466]">
                        <span>
                          {chapter.num} / 08 — {chapter.label}
                        </span>
                        <span className="text-[#8f877f]">·</span>
                        <span className="text-[#b5ada3]">{chapter.role}</span>
                      </div>

                      {isFirst ? (
                        <h1 className="mt-3 font-serif text-[2.65rem] leading-[1.03] tracking-tight text-[#f8f3ec] sm:text-6xl lg:text-[4.5rem]">
                          {chapter.heading}{' '}
                          <span className="italic text-[#e8ba82]">{chapter.headingAccent}</span>
                        </h1>
                      ) : (
                        <h2 className="mt-3 font-serif text-[2.35rem] leading-[1.04] tracking-tight text-[#f8f3ec] sm:text-5xl lg:text-[4rem]">
                          {chapter.heading}{' '}
                          <span className="italic text-[#e8ba82]">{chapter.headingAccent}</span>
                        </h2>
                      )}

                      <p className="mt-4 text-sm leading-relaxed text-[#cfc7bd] sm:text-[15px]">
                        {chapter.summary}
                      </p>
                      <p className="mt-2.5 text-xs leading-relaxed text-[#999086] sm:text-[13px]">
                        {chapter.detail}
                      </p>

                      {isFirst && (
                        <div className="mt-6 flex flex-wrap items-center gap-3">
                          <Link
                            to={isAuthenticated ? '/dashboard' : '/login'}
                            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e5b57c] px-5 text-xs font-semibold text-[#110e0b] transition-colors hover:bg-[#f0c89a] sm:text-sm"
                          >
                            {isAuthenticated ? 'Open dashboard' : 'Sign in'}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => scrollToChapter(1)}
                            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[#f4efe8]/18 px-4 text-xs font-medium text-[#e7e0d7] transition-colors hover:border-[#d9a466]/50 hover:text-[#f8f3ec] cursor-pointer"
                          >
                            Scroll the story
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ) : (
          /* Static Fallback for Reduced Motion / No WebGL / SSR */
          <div ref={storyWrapperRef} className="pt-8">
            <LandingStaticFallback reason={fallbackReason ?? 'reduced-motion'} />
          </div>
        )}

        {/* Honest Features, Governance, CTA & Footer */}
        <LandingFeaturesSection isAuthenticated={isAuthenticated} />
      </main>
    </div>
  );
}
