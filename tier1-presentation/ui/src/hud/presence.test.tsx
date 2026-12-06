// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GlassProvider } from '../glass';
import { ConflictCard, NoticeBanner, PresenceAvatars, hudCss, initialsOf } from './index';

afterEach(cleanup);

const wrap = (node: React.ReactNode) => <GlassProvider frameSampling={false}>{node}</GlassProvider>;

describe('PresenceAvatars (MUS-01)', () => {
  const people = [
    { id: 'u1', name: 'Tom Ford', where: 'Levers', editing: true },
    { id: 'u2', name: 'Joe', where: 'Baseline' },
    { id: 'u3', name: 'Ana Ruiz' },
  ];

  it('derives initials from names', () => {
    expect(initialsOf('Joe')).toBe('J');
    expect(initialsOf('Tom Ford')).toBe('TF');
    expect(initialsOf('  mary jane watson ')).toBe('MW');
  });

  it('shows one monogram per person and lists name, place and editing on hover', () => {
    render(wrap(<PresenceAvatars people={people} />));
    const avatars = screen.getAllByTestId('presence-avatar');
    expect(avatars.map((a) => a.textContent)).toEqual(['TF', 'J', 'AR']);
    expect(avatars[0]!.getAttribute('data-editing')).toBe('true');
    expect(avatars[1]!.getAttribute('data-editing')).toBeNull();
    const pop = document.querySelector<HTMLElement>('.gp-presence-pop')!;
    expect([...pop.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'Tom FordeditingLevers',
      'JoeBaseline',
      'Ana Ruiz',
    ]);
    expect(screen.getByRole('group', { name: '3 people here' })).toBeTruthy();
  });

  it('folds the rest into +N beyond max and renders nothing when alone', () => {
    const { container, rerender } = render(wrap(<PresenceAvatars people={people} max={2} />));
    expect(screen.getAllByTestId('presence-avatar')).toHaveLength(2);
    expect(screen.getByText('+1')).toBeTruthy();
    rerender(wrap(<PresenceAvatars people={[]} />));
    expect(container.querySelector('.gp-presence')).toBeNull();
  });

  it('uses tokens only: no hex colours in the presence, notice and conflict rules', () => {
    const rules = hudCss.split('\n').filter((l) => /gp-(presence|avatar|notice|conflict)/.test(l));
    expect(rules.length).toBeGreaterThan(5);
    for (const r of rules) expect(r).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it('has no axe violations', async () => {
    const { container } = render(wrap(<PresenceAvatars people={people} />));
    const res = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(res.violations).toEqual([]);
  });
});

describe('NoticeBanner', () => {
  it('is a polite status line', () => {
    render(wrap(<NoticeBanner>Joe is editing the baseline</NoticeBanner>));
    expect(screen.getByRole('status').textContent).toBe('Joe is editing the baseline');
  });
});

describe('ConflictCard (MUS-01)', () => {
  it('lists each cell and sends nothing until a side is picked', () => {
    const keep = vi.fn();
    const take = vi.fn();
    render(
      wrap(
        <ConflictCard
          title="Joe changed the same numbers"
          items={[
            { id: 'a', text: 'Joe set Net target to $120M at 10:42. Yours: $130M.' },
            { id: 'b', text: 'Joe set Head start to 3 at 10:42. Yours: 2.' },
          ]}
          onKeepMine={keep}
          onTakeTheirs={take}
        />,
      ),
    );
    expect(screen.getByRole('alertdialog').textContent).toContain(
      'Joe set Net target to $120M at 10:42. Yours: $130M.',
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(keep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Take theirs' }));
    expect(take).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(keep).toHaveBeenCalledTimes(1);
  });
});
