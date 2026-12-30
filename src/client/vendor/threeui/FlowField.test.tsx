import { describe, expect, it, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFlowFieldDocument, NEUFORM_BATCH_DEFAULTS } from './FlowField';
import { FlowFieldBackdrop } from '@/components/layout/FlowFieldBackdrop';
import { AppLayout } from '@/components/layout/AppLayout';

const themeMock = {
  theme: 'dark' as 'dark' | 'light',
  toggleTheme: vi.fn(),
  setTheme: vi.fn(),
};

vi.mock('@/app/ThemeProvider', () => ({
  useTheme: () => themeMock,
}));

vi.mock('@/app/AuthProvider', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      name: 'Test User',
      email: 'test@example.com',
      activeOrg: { id: 'o1', name: 'Test Org', role: 'admin', currency: 'INR' },
      memberships: [{ id: 'o1', name: 'Test Org', role: 'admin', currency: 'INR' }],
    },
    isAuthenticated: true,
    loading: false,
    logout: vi.fn().mockResolvedValue(undefined),
    switchOrg: vi.fn().mockResolvedValue(undefined),
  }),
}));

describe('ThreeUI Flow Field integration', () => {
  const rawHtmlPath = resolve(__dirname, 'sources/flow-field.html');
  const rawHtml = readFileSync(rawHtmlPath, 'utf8');

  afterEach(() => {
    themeMock.theme = 'dark';
    vi.unstubAllGlobals();
  });

  it('strips the Cloudflare analytics beacon while keeping the original source intact', () => {
    expect(rawHtml).not.toContain('cloudflareinsights');
    expect(rawHtml).not.toContain('cf-beacon');
    expect(rawHtml).toContain('<div class="label">Flow Field</div>');
    expect(rawHtml).toContain('const PARTICLE_COUNT = 2500;');
    expect(rawHtml).toContain('let NOISE_SCALE = 0.0025;');
    expect(rawHtml).toContain('let SPEED = 1.2;');
    expect(rawHtml).toContain('const MOUSE_RADIUS = 150;');
    expect(rawHtml).toContain('const MOUSE_FORCE = 2.5;');
    expect(rawHtml).toContain("ctx.fillStyle = 'rgba(10, 10, 10, 0.03)';");
    expect(rawHtml).toContain('time += 0.0008;');
    // Original warm palette preserved verbatim
    expect(rawHtml).toContain('{ r: 200, g: 149, b: 108 }');
    expect(rawHtml).toContain('{ r: 212, g: 165, b: 116 }');
    expect(rawHtml).toContain('{ r: 224, g: 120, b: 80  }');
    expect(rawHtml).toContain('{ r: 190, g: 130, b: 90  }');
    expect(rawHtml).toContain('{ r: 230, g: 180, b: 140 }');
    expect(rawHtml).toContain('{ r: 210, g: 100, b: 70  }');
    expect(rawHtml).toContain('{ r: 180, g: 160, b: 120 }');
  });

  it('builds the focused document with default configuration, pointer forwarding, and tab pause hooks', () => {
    expect(NEUFORM_BATCH_DEFAULTS.speed).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.size).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.length).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.density).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.opacity).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.hue).toBe(0);
    expect(NEUFORM_BATCH_DEFAULTS.saturation).toBe(1);
    expect(NEUFORM_BATCH_DEFAULTS.brightness).toBe(1);

    const doc = buildFlowFieldDocument({
      variant: 'cube',
      mode: 'dark',
      speed: 1,
      size: 1,
      gap: 2,
      length: 1,
      density: 1,
      strokeWidth: 1,
      opacity: 1,
    });

    expect(doc).not.toContain('cloudflareinsights');
    expect(doc).toContain('const PARTICLE_COUNT = 2500;');
    expect(doc).toContain('let NOISE_SCALE = 0.0025;');
    expect(doc).toContain('ctx.lineWidth = p.size * 1;');
    expect(doc).toContain('threeui-pointer');
    expect(doc).toContain('threeui-pause');
    expect(doc).toContain('visibilitychange');
    expect(doc).toContain('data-threeui-focus');
    expect(doc).toContain('<div class="label">Flow Field</div>');
  });

  it('renders static dark background when prefers-reduced-motion is enabled', () => {
    vi.stubGlobal('window', {
      matchMedia: () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });

    const html = renderToStaticMarkup(<FlowFieldBackdrop />);
    expect(html).toContain('data-testid="flow-field-static-bg"');
    expect(html).not.toContain('data-testid="flow-field-backdrop"');
  });

  it('renders the Flow Field backdrop container when reduced motion is off', () => {
    vi.stubGlobal('window', {
      matchMedia: () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });

    const html = renderToStaticMarkup(<FlowFieldBackdrop />);
    expect(html).toContain('data-testid="flow-field-backdrop"');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('fixed inset-0 z-0');
  });

  it('uses the Corbel shell mesh background in AppLayout without mounting FlowFieldBackdrop', () => {
    const qc = new QueryClient();

    themeMock.theme = 'dark';
    const darkHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(darkHtml).not.toContain('data-testid="flow-field-backdrop"');
    expect(darkHtml).not.toContain('data-testid="flow-field-static-bg"');
    expect(darkHtml).toContain('cb-mesh');

    themeMock.theme = 'light';
    const lightHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <AppLayout />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(lightHtml).not.toContain('data-testid="flow-field-backdrop"');
    expect(lightHtml).not.toContain('data-testid="flow-field-static-bg"');
    expect(lightHtml).toContain('cb-mesh');
  });
});
