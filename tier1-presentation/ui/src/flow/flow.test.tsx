// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StepFlow } from './index';

afterEach(cleanup);

const steps = [
  { id: 'data', label: 'Data' },
  { id: 'settings', label: 'Settings' },
  { id: 'result', label: 'Result', disabled: true },
  { id: 'plan', label: 'Add to plan', disabled: true },
] as const;

describe('StepFlow', () => {
  it('marks the current step, ticks the ones before it and locks the ones not reachable', () => {
    render(
      <StepFlow label="Study steps" steps={steps} current="settings" onStep={() => undefined}>
        <p>body</p>
      </StepFlow>,
    );
    const list = screen.getByRole('list', { name: 'Study steps' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.getAttribute('data-state'))).toEqual(['done', 'current', 'todo', 'todo']);
    expect(within(list).getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('step');
    expect((within(list).getByRole('button', { name: 'Result' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('body')).toBeTruthy();
  });

  it('reports the step a person chooses, and shows the footer actions', () => {
    const onStep = vi.fn();
    render(
      <StepFlow label="Study steps" steps={steps} current="data" onStep={onStep} footer={<button type="button">Next</button>}>
        <p>body</p>
      </StepFlow>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onStep).toHaveBeenCalledWith('settings');
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
  });
});
