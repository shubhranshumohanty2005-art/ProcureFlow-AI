import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CORBEL_PALETTE_OPTIONS,
  CorbelActivityHeat,
  CorbelDonut,
  CorbelGauge,
  CorbelLensBarChart,
  CorbelPalettePicker,
  CorbelSegmented,
} from './CorbelPrimitives';

describe('CorbelPrimitives', () => {
  it('exposes all 4 Corbel palettes with Mono first', () => {
    expect(CORBEL_PALETTE_OPTIONS.map((p) => p.id)).toEqual([
      'mono',
      'pastel',
      'ocean',
      'sage',
    ]);
  });

  it('renders CorbelPalettePicker with accessible radio group and selected state', () => {
    const html = renderToStaticMarkup(
      <CorbelPalettePicker value="pastel" onChange={() => undefined} />,
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Mono');
    expect(html).toContain('Pastel');
    expect(html).toContain('Ocean');
    expect(html).toContain('Sage');
  });

  it('renders CorbelSegmented with tabs and counts', () => {
    const html = renderToStaticMarkup(
      <CorbelSegmented
        tabs
        label="Order status"
        items={[
          { id: 'all', label: 'All' },
          { id: 'open', label: 'Open' },
        ]}
        value="all"
        counts={{ all: 7, open: 3 }}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('>7<');
    expect(html).toContain('>3<');
  });

  it('renders CorbelGauge clamped within 0–100', () => {
    const html = renderToStaticMarkup(
      <CorbelGauge score={135} label="Health score" />,
    );
    expect(html).toContain('Health score: 100 of 100');
  });

  it('renders CorbelDonut and CorbelLensBarChart with live formatted values', () => {
    const donutHtml = renderToStaticMarkup(
      <CorbelDonut
        ariaLabel="Spend by category"
        parts={[
          { label: 'IT Hardware', value: 7500, formatted: '₹7.5K' },
          { label: 'Cloud', value: 2500, formatted: '₹2.5K' },
        ]}
      />,
    );
    expect(donutHtml).toContain('IT Hardware');
    expect(donutHtml).toContain('75%');

    const lensHtml = renderToStaticMarkup(
      <CorbelLensBarChart
        data={[
          { label: 'Oct', value: 12000, secondary: 15000 },
          { label: 'Nov', value: 18000, secondary: 15000 },
        ]}
        formatValue={(v) => `₹${v}`}
        formatAxis={(v) => `₹${Math.round(v)}`}
      />,
    );
    expect(lensHtml).toContain('Oct');
    expect(lensHtml).toContain('Nov');
    expect(lensHtml).toContain('vs budget');
  });

  it('renders CorbelActivityHeat honest empty state and populated grid', () => {
    const emptyHtml = renderToStaticMarkup(<CorbelActivityHeat timestamps={[]} />);
    expect(emptyHtml).toContain('Activity heatmap populates from real audit events.');

    const populatedHtml = renderToStaticMarkup(
      <CorbelActivityHeat timestamps={['2026-12-27T10:00:00Z', '2026-12-27T14:30:00Z']} />,
    );
    expect(populatedHtml).toContain('2 recent audit events');
  });
});
