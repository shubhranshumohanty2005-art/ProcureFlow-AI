import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { STORY_CHAPTERS, LICENSE_NOTICES } from './chapters';
import { LandingPage } from './LandingPage';
import { LandingFeaturesSection } from './LandingFeaturesSection';
import { LandingStaticFallback } from './LandingStaticFallback';

const authMock = {
  isAuthenticated: false,
  user: null,
  loading: false,
};

vi.mock('@/app/AuthProvider', () => ({
  useAuth: () => authMock,
}));

describe('ProcureFlow AI 8-Chapter 3D Landing Page', () => {
  it('defines all eight story chapters in the exact required order', () => {
    expect(STORY_CHAPTERS.map((c) => c.label)).toEqual([
      'Request',
      'Approve',
      'Quote',
      'Order',
      'Receive',
      'Match',
      'Protect',
      'Pay',
    ]);
  });

  it('ships self-hosted MIT, OFL-1.1, and ISC license files', () => {
    for (const notice of LICENSE_NOTICES) {
      expect(existsSync(resolve(process.cwd(), notice.path))).toBe(true);
    }
  });

  it('renders required nav links, all 8 chapters, and static fallback without fake claims or external assets', () => {
    authMock.isAuthenticated = false;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(html).toContain('How it works');
    expect(html).toContain('Features');
    expect(html).toContain('Sign in');
    expect(html).toContain('href="/login"');
    expect(html).toContain('href="#how-it-works"');
    expect(html).toContain('href="#features"');
    expect(html).toContain('data-testid="landing-static-fallback"');

    for (const label of ['Request', 'Approve', 'Quote', 'Order', 'Receive', 'Match', 'Protect', 'Pay']) {
      expect(html).toContain(label);
    }

    // Must never contain invented numbers, fake customers, demo CTAs, or third-party references
    expect(html).not.toMatch(/kibori/i);
    expect(html).not.toContain('Try the demo');
    expect(html).not.toContain('/login?demo=1');
    expect(html).not.toContain('TechCore');
    expect(html).not.toContain('PR-2026-0142');
    expect(html).not.toContain('INV-2026-0418');
    expect(html).not.toContain('29AABCT1332L1Z5');
    expect(html).not.toMatch(/\bSOC\s?2\b/i);
    expect(html).not.toMatch(/\bISO\s?27001\b/i);
    expect(html).not.toContain('fonts.googleapis.com');
  });

  it('renders static fallback with accessible reason metadata', () => {
    const noWebGl = renderToStaticMarkup(<LandingStaticFallback reason="no-webgl" />);
    expect(noWebGl).toContain('data-fallback-reason="no-webgl"');
    expect(noWebGl).toContain('devices without WebGL');

    const reduced = renderToStaticMarkup(<LandingStaticFallback reason="reduced-motion" />);
    expect(reduced).toContain('data-fallback-reason="reduced-motion"');
    expect(reduced).toContain('reduced motion');
  });

  it('shows Open dashboard link to /dashboard when signed in', () => {
    authMock.isAuthenticated = true;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingFeaturesSection isAuthenticated={true} />
      </MemoryRouter>,
    );
    expect(html).toContain('Open dashboard');
    expect(html).toContain('href="/dashboard"');
    authMock.isAuthenticated = false;
  });
});
