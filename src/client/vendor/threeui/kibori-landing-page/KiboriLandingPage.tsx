/*
 * Vendored from @designcodeio/threeui (KiboriLandingPage).
 * Source bundle: https://threeui.com/source-code/kibori-landing-page.json
 * Canonical HTML: /landing-pages/kibori.html (exact design, shaders, and 17 SHA-256 verified local assets,
 * updated with ProcureFlow AI copy and /login navigation bridge).
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import '../threeui.css';

export type KiboriLandingPageProps = {
  className?: string;
  style?: CSSProperties;
  onNavigate?: (to: '/login' | '/dashboard') => void;
};

export function KiboriLandingPage({
  className = '',
  style,
  onNavigate,
}: KiboriLandingPageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [documentVisible, setDocumentVisible] = useState(
    () => typeof document === 'undefined' || !document.hidden,
  );
  const [hostVisible, setHostVisible] = useState(true);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setHostVisible(entry?.isIntersecting ?? true),
      { rootMargin: '80px' },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const update = () => setDocumentVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  useEffect(() => {
    if (!onNavigate || typeof window === 'undefined') return undefined;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as { type?: unknown; to?: unknown } | null;
      if (data?.type !== 'pf-navigate') return;
      if (data.to === '/login' || data.to === '/dashboard') {
        onNavigate(data.to);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onNavigate]);

  const mounted = hostVisible && documentVisible;
  useEffect(() => setReady(false), [mounted]);

  return (
    <div
      ref={hostRef}
      className={`threeui-background kibori-landing-page${className ? ` ${className}` : ''}`}
      role="group"
      aria-label="Interactive ProcureFlow AI landing page"
      data-state={!mounted ? 'paused' : ready ? 'ready' : 'loading'}
      style={{
        position: 'relative',
        overflow: 'hidden',
        background: '#0a0806',
        pointerEvents: 'auto',
        ...style,
      }}
    >
      {mounted ? (
        <iframe
          ref={iframeRef}
          title="ProcureFlow AI"
          src="/landing-pages/kibori.html"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          loading="eager"
          onLoad={() => setReady(true)}
          style={{
            position: 'absolute',
            inset: 0,
            display: 'block',
            width: '100%',
            height: '100%',
            border: 0,
            background: '#0a0806',
            opacity: ready ? 1 : 0,
            pointerEvents: ready ? 'auto' : 'none',
            transition: 'opacity 240ms ease-out',
          }}
        />
      ) : null}
    </div>
  );
}
