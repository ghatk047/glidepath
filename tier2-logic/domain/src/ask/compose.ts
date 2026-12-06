/**
 * ASK-01 answer (pure): the answer is a list of parts composed from templates and the engine's numbers. Text parts hold
 * no digit; a number is a `value` or `delta` part from the evaluation; a registry label is a `label` part. The model's
 * prose never enters (its summary is shown separately, and only after the guard).
 */
import { COPY, solverLabel } from './copy';
import { askCellKey } from './preview';
import type { AnswerPart, AskChange, AskIntent, AskPreview, ExplainFacts, ValidatedCall } from './types';

const text = (t: string): AnswerPart => ({ kind: 'text', text: t });
const label = (t: string): AnswerPart => ({ kind: 'label', text: t });

export interface ComposeInput {
  readonly intent: AskIntent;
  readonly validated: readonly ValidatedCall[];
  readonly preview?: AskPreview | undefined;
  readonly facts?: readonly ExplainFacts[] | undefined;
  /** After the apply: the solver run has been started (the sentence says so). */
  readonly applied?: boolean | undefined;
}

const changeLabel = (c: AskChange): string => (c.memberLabel === '' ? c.label : `${c.label} · ${c.memberLabel}`);

function changeParts(c: AskChange): AnswerPart[] {
  const cell = askCellKey(c.member === '' ? c.var : `${c.var}[${c.member}]`);
  return [
    label(changeLabel(c)),
    text(COPY.arrow),
    c.from === null
      ? { kind: 'value', cell, value: c.to, unit: c.unit }
      : { kind: 'delta', cell, from: c.from, to: c.to, unit: c.unit },
    text(COPY.period),
  ];
}

function netParts(preview: AskPreview): AnswerPart[] {
  const row = preview.results.find((r) => r.node === 'res.net') ?? preview.results[0];
  if (row === undefined) return [];
  const cell = askCellKey(row.node);
  const head: AnswerPart[] = row.node === 'res.net' ? [text(` ${COPY.netSavings}`)] : [text(' '), label(row.label), text(COPY.isWord)];
  return [
    ...head,
    { kind: 'value', cell, value: row.after, unit: row.unit },
    text(COPY.open),
    { kind: 'delta', cell, from: row.before, to: row.after, unit: row.unit },
    text(`)${COPY.period}`),
  ];
}

function explainParts(f: ExplainFacts): AnswerPart[] {
  if (f.value === null) return [];
  const out: AnswerPart[] = [label(f.label), text(COPY.isWord), { kind: 'value', cell: askCellKey(f.cell), value: f.value, unit: f.unit }];
  const drivers = f.drivers.filter((d) => d.value !== null);
  if (drivers.length > 0) {
    out.push(text(COPY.topDrivers));
    drivers.forEach((d, i) => {
      if (i > 0) out.push(text(COPY.sep));
      out.push(label(d.label), text(' '), { kind: 'value', cell: askCellKey(d.cell), value: d.value!, unit: d.unit });
    });
  }
  out.push(text(COPY.period));
  return out;
}

/** The answer parts of an ask. Never throws: nothing proposed that survived is "No model input matches that question." */
export function composeAnswer(input: ComposeInput): AnswerPart[] {
  const ok = input.validated.filter((v) => v.status === 'ok');
  if (input.intent === 'unsupported' || input.validated.length === 0) return [text(COPY.unsupported)];
  if (ok.length === 0) return [text(COPY.nothingToChange)];

  const parts: AnswerPart[] = [];
  const space = (): void => {
    if (parts.length > 0) parts.push(text(' '));
  };
  const changes = ok.flatMap((v) => (v.change ? [v.change] : []));
  for (const c of changes) {
    space();
    parts.push(...changeParts(c));
  }
  if (changes.length > 0 && input.preview) parts.push(...netParts(input.preview));
  for (const f of input.facts ?? []) {
    const p = explainParts(f);
    if (p.length > 0) {
      space();
      parts.push(...p);
    }
  }
  for (const v of ok) {
    if (v.solver === undefined) continue;
    space();
    parts.push(text(input.applied === true ? COPY.started : COPY.willStart), label(solverLabel(v.solver.problem)), text(input.applied === true ? COPY.onYourDraft : COPY.onDraft));
  }
  return parts.length === 0 ? [text(COPY.nothingToChange)] : parts;
}
