// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CASCADE_PLOT, Cascade, cascadeCeiling, cascadeCss, cascadeGeometry, type CascadeStep } from './index';

afterEach(cleanup);

const steps: CascadeStep[] = [
  { key: 'gross', label: 'Identified', value: 100, from: 0, to: 100, tone: 'total', cell: 'res.tot_iy[]' },
  { key: 'soft', label: 'Soft', value: -20, from: 100, to: 80, tone: 'soft' },
  { key: 'avoidance', label: 'Avoidance', value: -10, from: 80, to: 70, tone: 'avoid' },
  { key: 'oneTime', label: 'One-time', value: -5, from: 70, to: 65, tone: 'once' },
  { key: 'hardRecurring', label: 'Hard recurring', value: 65, from: 0, to: 65, tone: 'hard', parts: [{ key: 'opex', value: 52 }, { key: 'capex', value: 13 }] },
];

describe('cascadeGeometry', () => {
  it('draws each bar from y(from) to y(to) on a linear axis from 0 to the highest extent', () => {
    const g = cascadeGeometry(steps);
    const h = CASCADE_PLOT.bottom - CASCADE_PLOT.top;
    expect(cascadeCeiling(steps)).toBe(100);
    expect(g.bars[0]!.y).toBeCloseTo(CASCADE_PLOT.top);
    expect(g.bars[0]!.height).toBeCloseTo(h);
    expect(g.bars[1]!.y).toBeCloseTo(CASCADE_PLOT.top);
    expect(g.bars[1]!.height).toBeCloseTo(h * 0.2);
    expect(g.bars[4]!.height).toBeCloseTo(h * 0.65);
    // the stacked result: parts fill the bar bottom-up in proportion
    const [opex, capex] = g.bars[4]!.parts;
    expect(opex!.height + capex!.height).toBeCloseTo(g.bars[4]!.height);
    expect(capex!.height / g.bars[4]!.height).toBeCloseTo(0.2);
    expect(capex!.y).toBeLessThan(opex!.y);
  });
  it('a reference above every bar raises the axis; none leaves yRef null; an empty bar has no height', () => {
    expect(cascadeGeometry(steps, 200).bars[0]!.height).toBeCloseTo((CASCADE_PLOT.bottom - CASCADE_PLOT.top) / 2);
    expect(cascadeGeometry(steps).yRef).toBeNull();
    const empty = cascadeGeometry([{ key: 'a', label: 'A', value: 0, from: 0, to: 0, tone: 'total' }]);
    expect(empty.bars[0]!.height).toBe(0);
    expect(cascadeCeiling([])).toBe(1);
  });
});

describe('Cascade', () => {
  it('names every bar with its value and the reference line, and draws the stacked part', () => {
    render(<Cascade label="Savings quality" steps={steps} reference={{ value: 90, label: 'Bar' }} />);
    expect(screen.getByRole('group', { name: 'Savings quality' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Identified $100.0M' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Soft −$20.0M' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Hard recurring $65.0M' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Bar $90.0M' })).toBeTruthy();
    expect(document.querySelectorAll('.gp-cascade-part')).toHaveLength(2);
  });
  it('makes only the bars with a cell keyboard buttons', () => {
    const onStep = vi.fn();
    render(<Cascade label="c" steps={steps} onStep={onStep} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.keyDown(buttons[0]!, { key: 'Enter' });
    fireEvent.click(buttons[0]!);
    expect(onStep).toHaveBeenCalledTimes(2);
    expect(onStep.mock.calls[0]![0].cell).toBe('res.tot_iy[]');
  });
  it('uses tokens only and has no accessibility violations', async () => {
    expect(cascadeCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(/);
    const { container } = render(<Cascade label="Savings quality" steps={steps} reference={{ value: 90, label: 'Bar' }} />);
    const res = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(res.violations).toEqual([]);
  });
});
