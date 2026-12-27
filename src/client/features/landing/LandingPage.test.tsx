import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LandingPage } from './LandingPage';

vi.mock('@/app/AuthProvider', () => ({
  useAuth: () => ({
    isAuthenticated: false,
    user: null,
    loading: false,
  }),
}));

const EXPECTED_ASSETS = [
  '290e6267dd833bf5.woff2',
  '3fdae1011669e390.woff2',
  '547ad9fdaeb0ae43.woff2',
  '5a51946dfffa8297.woff2',
  '5eb09b5ac0e28b67.woff2',
  '6744a7f509ebc6ab.woff2',
  '8909904ab6c872eb.woff2',
  'art-0.svg',
  'art-1.svg',
  'art-2.svg',
  'c15ddd00a9927b56.woff2',
  'd0014821252a8a77.woff2',
  'eadedd9e13c25824.woff2',
  'ef572f9187a8be01.woff2',
  'f0bb586459ce8f09.woff2',
  'kibori-atelier-seal-v2.webp',
  'kibori-workshop-print-v2.webp',
];

describe('KiboriLandingPage (ProcureFlow AI)', () => {
  const htmlPath = resolve(process.cwd(), 'public/landing-pages/kibori.html');
  const html = readFileSync(htmlPath, 'utf8');

  it('mounts the sandboxed KiboriLandingPage iframe full-viewport on /', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(markup).toContain('kibori-landing-page');
    expect(markup).toContain('src="/landing-pages/kibori.html"');
    expect(markup).toContain('aria-label="Interactive ProcureFlow AI landing page"');
    expect(markup).toContain('sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"');
  });

  it('serves all 17 verified local binary assets with no external supabase URLs', () => {
    for (const file of EXPECTED_ASSETS) {
      const fullPath = resolve(process.cwd(), 'public/landing-pages/kibori-assets', file);
      expect(existsSync(fullPath)).toBe(true);
    }
    expect(html).not.toContain('supabase.co');
    expect(html).not.toContain('cloudflareinsights');
  });

  it('updates visible copy, navigation, and chapters to ProcureFlow AI', () => {
    expect(html).toContain('<title>ProcureFlow AI — Purchasing with control</title>');
    expect(html).toContain('How it works');
    expect(html).toContain('Features');
    expect(html).toContain('Sign in');
    expect(html).toContain('data-go="signin"');
    expect(html).toContain("type: 'pf-navigate', to: '/login'");
    expect(html).toContain('>Procure</span>');
    expect(html).toContain('>Flow</em>');

    for (const chapter of ['Request', 'Approve', 'Quote', 'Order', 'Receive', 'Match', 'Protect', 'Pay']) {
      expect(html).toContain(`<div class="big">${chapter}</div>`);
    }

    // Guard against null .lk-v selector that previously halted loader at 86%
    expect(html).toContain('if (!el) return;');

    // No leftover woodshop contact details or fake demo/cert claims
    expect(html).not.toContain('hello@kibori.jp');
    expect(html).not.toContain('Nishijin, Kyoto');
    expect(html).not.toContain('+81 75 431 0000');
    expect(html).not.toContain('Try the demo');
    expect(html).not.toMatch(/\bSOC\s?2\b/i);
    expect(html).not.toMatch(/\bISO\s?27001\b/i);
  });
});
