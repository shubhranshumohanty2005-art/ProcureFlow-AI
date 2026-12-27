import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Link } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Plus } from 'lucide-react';
import { Button } from './button';
import { InteractiveHoverButton } from './interactive-hover-button';

describe('InteractiveHoverButton and global Button hover effect', () => {
  it('renders InteractiveHoverButton with sliding text, arrow overlay, and expanding dot', () => {
    const html = renderToStaticMarkup(<InteractiveHoverButton text="Continue" />);
    expect(html).toContain('Continue');
    expect(html).toContain('group-hover:translate-x-12');
    expect(html).toContain('group-hover:scale-[1.8]');
    expect(html).toContain('rounded-full');
  });

  it('applies interactive hover effect to standard Button variants', () => {
    for (const variant of ['default', 'secondary', 'outline', 'ghost', 'destructive', 'success'] as const) {
      const html = renderToStaticMarkup(<Button variant={variant}>Save changes</Button>);
      expect(html).toContain('Save changes');
      expect(html).toContain('group-hover:scale-[1.8]');
      expect(html).toContain('group-hover:translate-x-10');
      expect(html).toContain('lucide-arrow-right');
    }
  });

  it('applies interactive hover effect cleanly with asChild links', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <Button asChild>
          <Link to="/requests">
            <Plus />
            New Request
          </Link>
        </Button>
      </MemoryRouter>,
    );
    expect(html).toContain('<a ');
    expect(html).toContain('href="/requests"');
    expect(html).toContain('New Request');
    expect(html).toContain('group-hover:scale-[1.8]');
    expect(html).toContain('lucide-arrow-right');
  });

  it('keeps icon buttons and inline links clean without the expanding dot', () => {
    const iconHtml = renderToStaticMarkup(
      <Button size="icon-sm" aria-label="Add">
        <Plus />
      </Button>,
    );
    expect(iconHtml).not.toContain('group-hover:scale-[1.8]');

    const linkHtml = renderToStaticMarkup(<Button variant="link">Learn more</Button>);
    expect(linkHtml).not.toContain('group-hover:scale-[1.8]');
  });

  it('excludes GlassDockSidebar from the global interactive hover button effect', () => {
    const sidebarSource = readFileSync(
      resolve(process.cwd(), 'src/client/components/layout/GlassDockSidebar.tsx'),
      'utf8',
    );
    expect(sidebarSource).not.toContain('<Button');
    expect(sidebarSource).not.toContain('InteractiveHoverButton');
  });
});
