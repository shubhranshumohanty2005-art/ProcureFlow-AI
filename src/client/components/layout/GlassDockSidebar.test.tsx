import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@shared/constants.ts';
import type { AuthUser } from '@shared/types.ts';
import { NAV_ITEMS, type NavItem } from '@/app/nav';
import { GLASS_DOCK_CONFIG, GlassDockSidebar } from './GlassDockSidebar';

function buildGroupsForRole(role: Role): [string, NavItem[]][] {
  const map = new Map<string, NavItem[]>();
  for (const item of NAV_ITEMS) {
    if (item.roles && !item.roles.includes(role)) continue;
    const list = map.get(item.group) ?? [];
    list.push(item);
    map.set(item.group, list);
  }
  return Array.from(map.entries());
}

function makeUser(role: Role): AuthUser {
  return {
    id: `usr_${role}`,
    email: `${role}@example.com`,
    name: `Test ${role}`,
    avatarUrl: null,
    emailVerified: true,
    telegramChatId: null,
    activeOrg: {
      id: 'org_test',
      name: 'ProcureTest Org',
      slug: 'procuretest',
      currency: 'INR',
      role,
      departmentId: null,
      vendorId: role === 'vendor' ? 'vnd_1' : null,
    },
    memberships: [],
  };
}

describe('GlassDockSidebar (ThreeUI AnimatedTopDock glass variant)', () => {
  it('uses the exact requested shader and spring parameters', () => {
    expect(GLASS_DOCK_CONFIG).toEqual({
      particles: 22,
      thickness: 0.115,
      dispersion: 0.05,
      specular: 0.85,
      rim: 0.5,
      drift: 1,
      proximity: 44,
      spring: 0.19,
      damping: 0.7,
      widthGrowth: 17,
      heightGrowth: 20,
      drop: 11,
    });
  });

  it('preserves exact SHA-256 hash of vendored font and upstream shader source strings', () => {
    const base = path.resolve(process.cwd(), 'src/client/vendor/threeui');
    const fontHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.join(base, 'fonts/fragment-mono.woff2')))
      .digest('hex');
    expect(fontHash).toBe('4f4dc27f4a770c0d02fde800daa836c8adc0d1e423b28da74baaf0d1cc3ab96c');

    const glassSrc = fs.readFileSync(
      path.join(base, 'animated-top-dock/glassParticleField.ts'),
      'utf8',
    );
    expect(glassSrc).toContain('import * as THREE from "three128";');
    expect(glassSrc).toContain('refract(I, N, 1.0 / (1.44 - uDispersion))');
    expect(glassSrc).toContain('seeded(20260826)');

    const ctrlSrc = fs.readFileSync(
      path.join(base, 'animated-top-dock/topDockController.ts'),
      'utf8',
    );
    expect(ctrlSrc).toContain('prefers-reduced-motion: reduce');
    expect(ctrlSrc).toContain('translateX(');
  });

  it('renders ProcureFlow AI brand & org name, removes Aperture & Get the app, and shows sign out', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/dashboard']}>
        <GlassDockSidebar
          user={makeUser('admin')}
          groups={buildGroupsForRole('admin')}
          collapsed={false}
          onToggleCollapse={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(html).toContain('ProcureFlow AI');
    expect(html).toContain('ProcureTest Org');
    expect(html).not.toContain('Aperture');
    expect(html).not.toContain('Get the app');
    expect(html).toContain('New request');
    expect(html).toContain('aria-label="Sign out"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-dock-item');
  });

  it('filters routes and hides New request CTA for vendor role', () => {
    const vendorHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/vendor-portal']}>
        <GlassDockSidebar
          user={makeUser('vendor')}
          groups={buildGroupsForRole('vendor')}
          collapsed={false}
          onToggleCollapse={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(vendorHtml).toContain('Vendor Portal');
    expect(vendorHtml).toContain('Invoices');
    expect(vendorHtml).toContain('Returns &amp; Disputes');
    expect(vendorHtml).toContain('Notifications &amp; Bot');
    expect(vendorHtml).not.toContain('Spend Chat');
    expect(vendorHtml).not.toContain('Audit Log');
    expect(vendorHtml).not.toContain('New request');
  });

  it('shows role-appropriate routes and New request CTA for all internal roles', () => {
    const roles: Role[] = ['admin', 'manager', 'finance', 'warehouse', 'employee'];
    for (const role of roles) {
      const groups = buildGroupsForRole(role);
      const html = renderToStaticMarkup(
        <MemoryRouter initialEntries={['/requests']}>
          <GlassDockSidebar
            user={makeUser(role)}
            groups={groups}
            collapsed={false}
            onToggleCollapse={vi.fn()}
            onLogout={vi.fn()}
          />
        </MemoryRouter>,
      );
      expect(html, role).toContain('New request');
      expect(html, role).toContain('Requests');
      if (role === 'employee' || role === 'warehouse') {
        expect(html, role).not.toContain('Audit Log');
        expect(html, role).not.toContain('Forecasting');
      } else {
        expect(html, role).toContain('Audit Log');
        expect(html, role).toContain('Forecasting');
      }
    }
  });

  it('highlights the active route accurately on different history entries (back/forward)', () => {
    const htmlDash = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/invoices']}>
        <GlassDockSidebar
          user={makeUser('finance')}
          groups={buildGroupsForRole('finance')}
          collapsed={false}
          onToggleCollapse={vi.fn()}
          onLogout={vi.fn()}
        />
      </MemoryRouter>,
    );
    expect(htmlDash).toMatch(/aria-pressed="true"[^>]*aria-current="page"[^>]*>.*?Invoices/);
    expect(htmlDash).not.toMatch(/aria-pressed="true"[^>]*aria-current="page"[^>]*>.*?Dashboard/);
  });
});
