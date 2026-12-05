// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dial, dialFraction, PromptBar, PROMPT_NOTE, RadioCard, Segmented, Stepper, Toggle, controlsCss } from './index';

afterEach(cleanup);

const rules = () =>
  [...controlsCss.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]!.trim() }));
const rule = (s: string) => rules().find((r) => r.selector === s)?.body ?? '';

describe('UI-10 Dial', () => {
  const props = { label: 'Brent', value: 5, min: 0, max: 10, step: 1, defaultValue: 5 };

  it('role=slider with aria values; arrow keys step; ghost tick marks default; arc is 270 degrees', () => {
    const onChange = vi.fn();
    render(<Dial {...props} onChange={onChange} />);
    const s = screen.getByRole('slider', { name: 'Brent' });
    expect(s.getAttribute('aria-valuenow')).toBe('5');
    expect(s.getAttribute('aria-valuemin')).toBe('0');
    expect(s.getAttribute('aria-valuemax')).toBe('10');
    fireEvent.keyDown(s, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(6);
    fireEvent.keyDown(s, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(4);
    expect(screen.getByTestId('dial-ghost')).toBeTruthy();
    expect(s.querySelector('.gp-dial-track')!.getAttribute('d')).toMatch(/A37 37 0 1 1/);
  });

  it('clamps at the ends; a click sets the value at its angle and a drag follows the pointer (UAT-06)', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const { rerender } = render(<Dial {...props} value={10} onChange={onChange} onCommit={onCommit} />);
    const s = screen.getByRole('slider');
    fireEvent.keyDown(s, { key: 'ArrowUp' });
    expect(onChange).not.toHaveBeenCalled();
    rerender(<Dial {...props} onChange={onChange} onCommit={onCommit} />);
    onCommit.mockClear();
    // a 96 px dial at the origin: centre (48, 48)
    s.getBoundingClientRect = () => ({ left: 0, top: 0, width: 96, height: 96, right: 96, bottom: 96, x: 0, y: 0, toJSON: () => ({}) });
    // straight up is the middle of the 270° sweep
    fireEvent.pointerDown(s, { clientX: 48, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(s, { pointerId: 1 });
    expect(onCommit).not.toHaveBeenCalled(); // already 5: nothing to write
    // straight right is three quarters of the sweep; the dial shows it at once
    fireEvent.pointerDown(s, { clientX: 96, clientY: 48, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(8);
    expect(s.getAttribute('aria-valuenow')).toBe('8');
    // dragging round to the bottom-left start of the arc
    fireEvent.pointerMove(s, { clientX: 0, clientY: 96, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(0);
    fireEvent.pointerUp(s, { pointerId: 1 });
    expect(onCommit).toHaveBeenLastCalledWith(0);
    // the gap at the bottom snaps to the nearer end
    fireEvent.pointerDown(s, { clientX: 60, clientY: 96, pointerId: 1 });
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.pointerUp(s, { pointerId: 1 });
    expect(onCommit).toHaveBeenLastCalledWith(10);
  });

  it('dialFraction maps an angle onto the sweep', () => {
    expect(dialFraction(0, -1)).toBeCloseTo(0.5);
    expect(dialFraction(-1, 1)).toBeCloseTo(0);
    expect(dialFraction(1, 1)).toBeCloseTo(1);
    expect(dialFraction(-0.1, 1)).toBe(0);
    expect(dialFraction(0.1, 1)).toBe(1);
  });

  it('has no axe violations', async () => {
    const { container } = render(<Dial {...props} />);
    expect((await axe.run(container)).violations).toEqual([]);
  });
});

describe('UI-10 Toggle, Stepper, Segmented, RadioCard', () => {
  it('Toggle springs on the toggle spring token and reports changes', () => {
    expect(rule('.gp-toggle-track::after')).toContain('transition: transform');
    expect(rule('.gp-toggle-track::after')).toContain('var(--motion-spring)');
    const onChange = vi.fn();
    render(<Toggle label="Lever" value={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Lever' }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('Stepper steps by step and accepts typed entry', () => {
    const onChange = vi.fn();
    render(<Stepper label="US FTE" value={1000} step={50} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Increase US FTE' }));
    expect(onChange).toHaveBeenLastCalledWith(1050);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease US FTE' }));
    expect(onChange).toHaveBeenLastCalledWith(950);
    const input = screen.getByRole('textbox', { name: 'US FTE' }) as HTMLInputElement;
    expect(input.value).toBe('1,000');
    fireEvent.change(input, { target: { value: '1,234' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith(1234);
  });

  it('Segmented marks the choice with aria-pressed and reports ids', () => {
    const onChange = vi.fn();
    render(
      <Segmented label="Method" value="2" options={[{ id: '1', label: 'Proportional' }, { id: '2', label: 'Equal' }]} onChange={onChange} />,
    );
    expect(screen.getByRole('button', { name: 'Equal' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Proportional' }));
    expect(onChange).toHaveBeenCalledWith('1');
  });

  it('RadioCard checked = glass-2 + hairline', () => {
    expect(rule('.gp-radio-card[data-checked]')).toContain('background: var(--glass-2)');
    expect(rule('.gp-radio-card[data-checked]')).toContain('border-color: var(--glass-line)');
    const onChange = vi.fn();
    const { container } = render(
      <RadioCard label="Objective" value="a" options={[{ id: 'a', label: 'Max net' }, { id: 'b', label: 'Min risk' }]} onChange={onChange} />,
    );
    const cards = container.querySelectorAll('.gp-radio-card');
    expect(cards[0]!.hasAttribute('data-checked')).toBe(true);
    expect(cards[1]!.hasAttribute('data-checked')).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Min risk' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('has no axe violations', async () => {
    const { container } = render(
      <div>
        <Toggle label="Lever" value />
        <Stepper label="FTE" value={1} step={1} />
        <Segmented label="M" value="a" options={[{ id: 'a', label: 'A' }]} />
        <RadioCard label="O" value="a" options={[{ id: 'a', label: 'A' }]} />
      </div>,
    );
    expect((await axe.run(container)).violations).toEqual([]);
  });
});

describe('UI-10 PromptBar', () => {
  it('submits the value and says it ends in a reviewable changeset', () => {
    const onSubmit = vi.fn();
    render(<PromptBar value="Set up Alaska for CY27" onSubmit={onSubmit} />);
    expect(screen.getByText(PROMPT_NOTE).textContent).toMatch(/reviewable changeset/);
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    expect(onSubmit).toHaveBeenCalledWith('Set up Alaska for CY27');
  });

  it('has no hex colours or raw pixel sizes in the CSS (tokens only)', () => {
    expect(controlsCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(controlsCss.replace(/\b1px\b/g, '')).not.toMatch(/\d\s?px\b/);
  });
});
