import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DraggableWidgetGrid, type WidgetItem } from './draggable-widget-grid';

const TEST_ITEMS: WidgetItem[] = [
  { id: 'a', size: 'wide', label: 'Wide widget' },
  { id: 'b', size: 'sm', label: 'Small widget B' },
  { id: 'c', size: 'sm', label: 'Small widget C' },
];

describe('DraggableWidgetGrid', () => {
  it('renders an accessible tiled widget grid with keyboard instructions', () => {
    const html = renderToStaticMarkup(
      <DraggableWidgetGrid
        items={TEST_ITEMS}
        renderItem={(item) => <div>{item.label}</div>}
      />,
    );

    expect(html).toContain('role="list"');
    expect(html).toContain('data-slot="widget-grid"');
    expect(html).toContain('data-slot="widget"');
    expect(html).toContain('data-widget-id="a"');
    expect(html).toContain('data-widget-id="b"');
    expect(html).toContain('data-widget-id="c"');
    expect(html).toContain('hold Alt and press the arrow keys');
    expect(html).toContain('pf-widget-card');
  });

  it('scopes widget card aesthetics strictly under data-workspace="app" and excludes landing, login, and sidebar', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/client/styles/index.css'), 'utf8');
    expect(css).toContain('[data-workspace="app"] .pf-widget-card');

    const appLayout = readFileSync(
      resolve(process.cwd(), 'src/client/components/layout/AppLayout.tsx'),
      'utf8',
    );
    expect(appLayout).toContain('data-workspace="app"');

    const landing = readFileSync(
      resolve(process.cwd(), 'src/client/features/landing/LandingPage.tsx'),
      'utf8',
    );
    const login = readFileSync(
      resolve(process.cwd(), 'src/client/features/auth/LoginPage.tsx'),
      'utf8',
    );
    const sidebar = readFileSync(
      resolve(process.cwd(), 'src/client/components/layout/GlassDockSidebar.tsx'),
      'utf8',
    );

    expect(landing).not.toContain('DraggableWidgetGrid');
    expect(landing).not.toContain('data-workspace="app"');
    expect(login).not.toContain('DraggableWidgetGrid');
    expect(login).not.toContain('data-workspace="app"');
    expect(sidebar).not.toContain('DraggableWidgetGrid');
    expect(sidebar).not.toContain('pf-widget-card');
  });
});
