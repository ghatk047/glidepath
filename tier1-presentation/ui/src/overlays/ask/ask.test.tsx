// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlassProvider } from '../../glass';
import { AskSheet, askCss, type AskSheetProps } from './index';

afterEach(cleanup);

const base = (over: Partial<AskSheetProps> = {}): AskSheetProps => ({
  open: true,
  onClose: () => undefined,
  question: '',
  onQuestionChange: () => undefined,
  onSubmit: () => undefined,
  available: true,
  hint: null,
  chip: '~10–40 s · ~8–20k tokens · your Claude plan',
  phase: 'idle',
  canApply: false,
  onApply: () => undefined,
  onDiscard: () => undefined,
  onRetry: () => undefined,
  history: [],
  onPickHistory: () => undefined,
  ...over,
});
const view = (p: AskSheetProps) =>
  render(
    <GlassProvider frameSampling={false}>
      <AskSheet {...p} />
    </GlassProvider>,
  );

describe('AskSheet', () => {
  it('is a labelled, non-modal dialog with the field, the estimate chip and Ask', () => {
    view(base({ question: 'Why?' }));
    const d = screen.getByRole('dialog', { name: 'Ask the model' });
    expect(d.getAttribute('aria-modal')).toBe('false');
    expect(within(d).getByLabelText('Your question')).toBeTruthy();
    expect(within(d).getByTestId('ask-estimate').textContent).toBe('~10–40 s · ~8–20k tokens · your Claude plan');
    expect((within(d).getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('unavailable: the field and Ask are disabled and the hint says what to set', () => {
    view(base({ available: false, hint: 'Ask needs Claude Code on this Mac: set CLAUDE_CODE_OAUTH_TOKEN.', question: 'Why?' }));
    expect((screen.getByLabelText('Your question') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('CLAUDE_CODE_OAUTH_TOKEN');
  });

  it('the estimate chip is a label: it never disables the field or Ask', () => {
    view(base({ chip: '~10 min · ~900k tokens', question: 'Why?' }));
    expect((screen.getByLabelText('Your question') as HTMLTextAreaElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Enter asks, Shift+Enter does not, and an empty question cannot be sent', () => {
    const onSubmit = vi.fn();
    view(base({ question: 'Why?', onSubmit }));
    const q = screen.getByLabelText('Your question');
    fireEvent.keyDown(q, { key: 'Enter', shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(q, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    cleanup();
    const again = vi.fn();
    view(base({ question: '  ', onSubmit: again }));
    fireEvent.keyDown(screen.getByLabelText('Your question'), { key: 'Enter' });
    expect(again).not.toHaveBeenCalled();
  });

  it('running: the stage is announced and Ask is off', () => {
    view(base({ phase: 'running', stage: 'Checking against the model', question: 'Why?' }));
    expect(screen.getByRole('status').textContent).toBe('Checking against the model…');
    expect((screen.getByRole('button', { name: 'Ask' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('ready: CHANGES, RESULT, the answer and TRACE, with Apply to draft and Discard', () => {
    const onApply = vi.fn();
    const onDiscard = vi.fn();
    const onOpen = vi.fn();
    view(
      base({
        phase: 'ready',
        canApply: true,
        onApply,
        onDiscard,
        changes: [{ id: 'c1', label: 'Start month · Cloud', from: 'Mar', to: 'Apr' }],
        results: [{ id: 'res.net', label: 'Net savings', before: '$119.3M', after: '$117.1M', delta: '-$2.2M' }],
        answer: <>Net savings <b>$117.1M</b></>,
        summary: 'Start it later.',
        trace: [{ id: 't1', label: 'Gap', value: '$24M', drivers: [{ id: 'd1', label: 'Run-rate', value: '$29M' }], onOpen }],
      }),
    );
    expect(screen.getByRole('region', { name: 'Changes' }).textContent).toContain('Mar → Apr');
    expect(screen.getByRole('region', { name: 'Result' }).textContent).toContain('$119.3M → $117.1M (-$2.2M)');
    expect(screen.getByRole('region', { name: 'Answer' }).textContent).toContain('Start it later.');
    fireEvent.click(screen.getByRole('button', { name: 'Open the trace' }));
    expect(onOpen).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apply to draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onApply).toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalled();
  });

  it('ready with nothing to apply (an explanation) offers no way to apply', () => {
    view(base({ phase: 'ready', canApply: false, answer: 'Gap is' }));
    expect((screen.getByRole('button', { name: 'Apply to draft' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('failed: the title and detail, and Try again', () => {
    const onRetry = vi.fn();
    view(base({ phase: 'failed', error: { title: 'Could not read the reply', detail: 'Try again.' }, onRetry }));
    expect(screen.getByRole('alert').textContent).toContain('Could not read the reply');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('applied: Open draft and Open run', () => {
    const onOpenDraft = vi.fn();
    view(base({ phase: 'applied', answer: 'Done', onOpenDraft, onOpenRun: () => undefined }));
    fireEvent.click(screen.getByRole('button', { name: 'Open draft' }));
    expect(onOpenDraft).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Open run' })).toBeTruthy();
  });

  it('lists recent questions and picks one', () => {
    const onPickHistory = vi.fn();
    view(base({ history: [{ id: 'a1', question: 'Why is the gap what it is?', status: 'ready' }], onPickHistory }));
    fireEvent.click(screen.getByRole('button', { name: /Why is the gap/ }));
    expect(onPickHistory).toHaveBeenCalledWith('a1');
  });

  it('Escape closes it', () => {
    const onClose = vi.fn();
    view(base({ onClose }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('draws its colours from tokens: no hex or rgb literal', () => {
    expect(askCss).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it('has no axe violations in the ready state', async () => {
    view(base({ phase: 'ready', canApply: true, question: 'Why?', changes: [{ id: 'c', label: 'Start', from: 'Mar', to: 'Apr' }], answer: 'Done', history: [{ id: 'h', question: 'Earlier', status: 'ready' }] }));
    const res = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(res.violations.map((v) => v.id)).toEqual([]);
  });
});
