import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthProvider';
import { KiboriLandingPage } from '@/vendor/threeui/kibori-landing-page/KiboriLandingPage';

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
  const navigate = useNavigate();

  useEffect(() => {
    const title = 'ProcureFlow AI — Purchasing with control';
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

  const handleNavigate = useCallback(
    (to: '/login' | '/dashboard') => {
      if (to === '/login' && isAuthenticated) {
        navigate('/dashboard');
        return;
      }
      navigate(to);
    },
    [isAuthenticated, navigate],
  );

  return (
    <main className="fixed inset-0 h-screen w-screen overflow-hidden bg-[#0a0806]">
      <KiboriLandingPage
        className="h-full w-full"
        onNavigate={handleNavigate}
      />
    </main>
  );
}
