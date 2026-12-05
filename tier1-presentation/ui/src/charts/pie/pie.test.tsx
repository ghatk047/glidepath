// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import { fmt } from '../../format';
import { PIE_SLOTS, Pie, pieCss, pieGeometry } from './index';

afterEach(cleanup);

const slices = [
  { key: 'labour', label: 'Labour', value: 120, share: 0.5 },
  { key: 'technology', label: 'Technology', value: 72, share: 0.3 },
  { key: 'locked', label: 'Core platforms', value: 0, share: 0 },
  { key: 'cross', label: 'Cross-cutting', value: 48, share: 0.2 },
];

describe('charts/pie (UAT-05)', () => {
  it('lays tier 2 shares end to end from 12 o\'clock; an empty slice draws nothing', () => {
    const g = pieGeometry(slices);
    expect(g.map((s) => s.key)).toEqual(['labour', 'technology', 'cross']);
    expect(g.map((s) => [s.start, s.end])).toEqual([
      [0, 0.5],
      [0.5, 0.8],
      [0.8, 1],
    ]);
    // a single whole slice still draws (two halves)
    expect(pieGeometry([{ key: 'all', share: 1 }])[0]!.path.match(/M/g)).toHaveLength(2);
    // shares past the whole are cut at the end of the circle
    expect(pieGeometry([{ key: 'a', share: 0.8 }, { key: 'b', share: 0.8 }]).at(-1)!.end).toBe(1);
  });

  it('labels each slice with its value and share as sent, colours by palette slot, and the total in the hole', () => {
    const { container } = render(<Pie slices={slices} total={240} totalLabel="run-rate" title="Savings by category" />);
    expect(screen.getByRole('img', { name: 'Savings by category' })).toBeTruthy();
    const rows = [...container.querySelectorAll('[data-legend]')];
    expect(rows.map((r) => r.textContent)).toEqual(
      slices.map((s) => `${s.label}${fmt.money(s.value)}${fmt.pct(s.share, { digits: 0 })}`),
    );
    expect(container.querySelector('.gp-pie-centre')!.textContent).toBe(fmt.money(240));
    expect(container.querySelectorAll('.gp-pie-slice')).toHaveLength(3);
    expect(container.querySelector('[data-slice="cross"]')!.getAttribute('data-slot')).toBe('3');
    for (let i = 0; i < PIE_SLOTS; i++) expect(pieCss).toContain(`[data-slot="${String(i)}"] { fill: var(--series-${String(i + 1)})`);
    expect(pieCss).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
  });

  it('hover lights a slice and its legend row together', () => {
    const { container } = render(<Pie slices={slices} title="Savings" />);
    fireEvent.pointerEnter(container.querySelector('[data-legend="technology"]')!);
    expect(container.querySelector('.gp-pie')!.getAttribute('data-hover')).toBe('technology');
    expect(container.querySelector('[data-slice="technology"]')!.hasAttribute('data-hover')).toBe(true);
    fireEvent.pointerLeave(container.querySelector('[data-legend="technology"]')!);
    expect(container.querySelector('.gp-pie')!.hasAttribute('data-hover')).toBe(false);
  });

  it('has no axe violations', async () => {
    const { container } = render(<Pie slices={slices} total={240} title="Savings" />);
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
