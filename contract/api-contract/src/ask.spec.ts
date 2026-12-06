import { describe, expect, it } from 'vitest';
import { AnswerPart, AskApplyConflict, AskJob, AskListQuery, AskRequest, AskStatus, ASK_QUESTION_MAX } from './ask';
import { askRouteFixtures } from './fixtures/ask';
import { askRoutes } from './routes';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => schema.safeParse(v).success;

describe('ask contract', () => {
  it('every ask route has a fixture whose parts parse', () => {
    expect(Object.keys(askRouteFixtures).sort()).toEqual(Object.keys(askRoutes).sort());
    expect(ok(AskStatus, askRouteFixtures.askStatus.response)).toBe(true);
    for (const id of ['askCreate', 'askGet', 'askDiscard'] as const) expect(ok(AskJob, askRouteFixtures[id].response)).toBe(true);
    expect(ok(AskJob, askRouteFixtures.askApply.response.job)).toBe(true);
    for (const a of askRouteFixtures.askList.response.asks) expect(ok(AskJob, a)).toBe(true);
  });
  it('a question is 1..500 characters, trimmed', () => {
    expect(ok(AskRequest, { scenarioId: 's', question: 'Why?' })).toBe(true);
    expect(ok(AskRequest, { scenarioId: 's', question: '   ' })).toBe(false);
    expect(ok(AskRequest, { scenarioId: 's', question: 'x'.repeat(ASK_QUESTION_MAX + 1) })).toBe(false);
  });
  it('the list holds at most 10', () => {
    expect(ok(AskListQuery, { limit: '5' })).toBe(true);
    expect(ok(AskListQuery, { limit: '11' })).toBe(false);
  });
  it('answer parts are text, label, value or delta only', () => {
    expect(ok(AnswerPart, { kind: 'value', cell: 'res.net[]', value: 1, unit: '$M' })).toBe(true);
    expect(ok(AnswerPart, { kind: 'html', text: '<b>' })).toBe(false);
  });
  it('the apply conflict is a 409 problem with conflict: true', () => {
    const base = { type: 'about:blank', title: 'Changed', status: 409, detail: 'The scenario changed.', conflict: true, serverVersion: 4 };
    expect(ok(AskApplyConflict, base)).toBe(true);
    expect(ok(AskApplyConflict, { ...base, conflict: false })).toBe(false);
  });
});
