import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import LandingFlowSections from './LandingFlowSections';
import LandingInteractiveSections from './LandingInteractiveSections';
import { LandingPage } from './LandingPage';

vi.mock('@/app/AuthProvider', () => ({
  useAuth: () => ({
    isAuthenticated: false,
    user: null,
    loading: false,
  }),
}));

vi.mock('@/app/ThemeProvider', () => ({
  useTheme: () => ({
    theme: 'light',
    toggleTheme: vi.fn(),
    setTheme: vi.fn(),
  }),
}));

describe('LandingPage', () => {
  it('renders the hero headline, navbar links, illustrative preview, and /login routes without demo CTA when signed out', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );

    expect(html).toContain('Purchasing on autopilot, with control');
    expect(html).toContain('Get started free');
    expect(html).toContain('Sign in');
    expect(html).toContain('href="/login"');
    expect(html).toContain('Illustrative preview');
    expect(html).toContain('href="#features"');
    expect(html).toContain('href="#how-it-works"');
    expect(html).toContain('href="#security"');
    expect(html).toContain('href="#faq"');
    // Must never display demo login CTA or fake seeded vendor/invoice data
    expect(html).not.toContain('Try the demo');
    expect(html).not.toContain('/login?demo=1');
    expect(html).not.toContain('VITE_DEMO_MODE');
    expect(html).not.toContain('Demo data');
    expect(html).not.toContain('TechCore');
    expect(html).not.toContain('PR-2026-0142');
    expect(html).not.toContain('INV-2026-0418');
    expect(html).not.toContain('PO-2026-0097');
    expect(html).not.toContain('29AABCT1332L1Z5');
    // Must never display fake certifications
    expect(html).not.toMatch(/\bSOC\s?2\b/i);
    expect(html).not.toMatch(/\bISO\s?27001\b/i);
  });

  it('renders problem, 6-step workflow, features bento grid, and illustrative invoice review without fake vendor names', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingFlowSections />
      </MemoryRouter>,
    );

    expect(html).toContain('Duplicate invoices slip through');
    expect(html).toContain('Employee Request');
    expect(html).toContain('Smart Approval');
    expect(html).toContain('Vendor Quotes &amp; PO');
    expect(html).toContain('Warehouse Delivery');
    expect(html).toContain('AI Invoice Match');
    expect(html).toContain('Ready to Pay');
    expect(html).toContain('Risk &amp; Governance');
    expect(html).toContain('Finance &amp; Planning');
    expect(html).toContain('Operations');
    expect(html).toContain('Channels &amp; Intake');
    expect(html).toContain('Illustrative example');
    expect(html).not.toContain('Demo data');
    expect(html).not.toContain('TechCore');
    expect(html).not.toContain('INV-2026-0418');
    expect(html).not.toContain('PO-2026-0094');
    expect(html).not.toContain('29AABCT1332L1Z5');
  });

  it('renders all 6 accessible role tabs, security section, FAQ accordion, and GitHub footer link', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingInteractiveSections isAuthenticated={false} />
      </MemoryRouter>,
    );

    for (const role of ['employee', 'manager', 'finance', 'warehouse', 'vendor', 'admin']) {
      expect(html).toContain(`id="role-tab-${role}"`);
      expect(html).toContain('role="tab"');
    }
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('Server-side role-based access');
    expect(html).toContain('Organization tenant isolation');
    expect(html).toContain('Immutable audit log');
    expect(html).toContain('Human review of AI output');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('https://github.com/shubhranshumohanty2005-art/ProcureFlow-AI');
  });

  it('shows Open dashboard CTA linking to /dashboard when signed in', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <LandingInteractiveSections isAuthenticated={true} />
      </MemoryRouter>,
    );

    expect(html).toContain('Open dashboard');
    expect(html).toContain('href="/dashboard"');
  });
});
