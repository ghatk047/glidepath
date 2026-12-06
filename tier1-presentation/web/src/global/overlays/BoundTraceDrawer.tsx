import { useEffect, useMemo, useState } from 'react';
import { ApiError, type CalcPart, type ExplainResponse, type PercentScale } from '@glidepath/api-contract';
import { EM_DASH } from '@glidepath/ui/format';
import { Skeleton } from '@glidepath/ui/glass';
import {
  TraceDrawer,
  type TraceContent,
  type TraceGroupItem,
  type TraceItem,
} from '@glidepath/ui/overlays/drawer';
import { formatFor, useBindContext, useTrace } from '../../bind';
import { useBundle } from '../../data';

/** Presses on these re-point the drawer instead of closing it (trace triggers, output numbers). */
export const TRACE_TRIGGERS = '[data-node],[data-trace],[data-mode="output"]';

/** The bundle's percent scale of a cell's variable or node (`id[member]`); none while unknown. */
export type ScaleOf = (cell: string) => PercentScale | null | undefined;

const NO_SCALE: ScaleOf = () => undefined;
const idOf = (cell: string) => cell.slice(0, cell.indexOf('[') < 0 ? undefined : cell.indexOf('['));

const show = (value: number | null, unit: string, scale?: PercentScale | null) =>
  value === null ? EM_DASH : formatFor(undefined, unit, undefined, scale)(value);

/** Rows of a group, as tier 2 counts them: "38" when all are listed, "12 of 38" otherwise. */
const countText = (listed: number, count: number) => (listed === count ? `${count}` : `${listed} of ${count}`);

/**
 * The formula with its numbers as tier 2 sent it (UAT-7): `value = label value × label value …`. Only the values are
 * formatted here, each in its own unit and percent scale; the words, order and operators are tier 2's.
 */
function calcLine(
  x: ExplainResponse,
  parts: readonly CalcPart[],
  showCell: (value: number | null, unit: string, cell: string) => string,
) {
  return (
    <>
      <b>{showCell(x.value, x.unit, x.node)}</b>
      {' = '}
      {parts.map((p, i) =>
        p.kind === 'text' ? (
          <span key={i}>{p.text}</span>
        ) : (
          <span key={i} data-calc-cell={p.cell ?? undefined}>
            {p.label ? `${p.label} ` : ''}
            <b>{p.cell === null && p.unit === '' ? show(p.value, '') : showCell(p.value, p.unit, p.cell ?? '')}</b>
          </span>
        ),
      )}
    </>
  );
}

/**
 * The drawer content for tier 2's explain answer, as sent: value, node id, formula in words and with its numbers,
 * the upstream chain from the farthest input to the cell itself (tier 2's `depth`, deepest first; the cell last,
 * highlighted), grouped by node or variable with tier 2's totals when it sends groups, and the top drivers in tier 2's
 * order.
 */
export function traceContent(x: ExplainResponse, scaleOf: ScaleOf = NO_SCALE): TraceContent {
  const showCell = (value: number | null, unit: string, cell: string) =>
    show(value, unit, scaleOf(cell));
  const ordered = x.upstream
    .map((u, i) => ({ u, i }))
    .sort((a, b) => b.u.depth - a.u.depth || a.i - b.i)
    .map(({ u }) => u);
  const chain = ordered.map((u): TraceItem => ({
    id: u.cell,
    label: u.label,
    value: showCell(u.value, u.unit, u.cell),
  }));
  const self: TraceItem = { id: x.node, label: x.label, value: showCell(x.value, x.unit, x.node) };
  const groups: TraceGroupItem[] | undefined = x.upstreamGroups?.map((g) => ({
    id: g.id,
    label: g.label,
    count: countText(g.listed, g.count),
    ...(g.total === null ? {} : { total: showCell(g.total, g.unit, g.id) }),
    single: g.count === 1,
    items: x.upstream
      .filter((u) => u.group === g.key)
      .map((u) => ({
        id: u.cell,
        label: g.count === 1 ? u.label : (u.memberLabel ?? u.label),
        value: showCell(u.value, u.unit, u.cell),
      })),
  }));
  return {
    title: x.label,
    value: showCell(x.value, x.unit, x.node),
    nodeId: x.node,
    formula: x.words,
    upstream: [...chain, self],
    drivers: x.drivers.map((d) => ({
      id: d.cell,
      label: d.label,
      value: showCell(d.value, d.unit, d.cell),
    })),
    ...(x.calc && x.calc.length > 0 ? { calc: calcLine(x, x.calc, showCell) } : {}),
    ...(groups && groups.length > 0 ? { upstreamGroups: groups } : {}),
  };
}

const loading = (cell: string): TraceContent => ({
  title: <Skeleton size="label" width="40%" />,
  value: <Skeleton size="block" width="60%" />,
  nodeId: cell,
  formula: <Skeleton size="label" width="80%" />,
});

/** Fetches `/nodes/:cell/explain` (`useTrace`) while mounted and hands the content up. */
function TraceSource({ cell, onContent }: { cell: string; onContent: (c: TraceContent) => void }) {
  const t = useTrace(cell);
  const { tenant } = useBindContext();
  const bundle = useBundle(tenant);
  const scaleOf = useMemo<ScaleOf>(() => {
    const byId = new Map<string, PercentScale | null>(
      [...(bundle.data?.variables ?? []), ...(bundle.data?.nodes ?? [])].map(
        (d) => [d.id, d.percentScale] as const,
      ),
    );
    return (c) => byId.get(idOf(c));
  }, [bundle.data]);
  useEffect(() => {
    if (t.data) onContent(traceContent(t.data, scaleOf));
    else if (t.isError)
      onContent({
        ...loading(cell),
        title: cell,
        value: EM_DASH,
        formula: t.error instanceof ApiError ? t.error.problem.detail : String(t.error),
      });
    else onContent(loading(cell));
  }, [t.data, t.isError, t.error, cell, onContent, scaleOf]);
  return null;
}

/** Trace drawer bound to a cell (`null` closes it; the last content stays while it slides out). */
export function BoundTraceDrawer({ cell, onClose }: { cell: string | null; onClose: () => void }) {
  const [content, setContent] = useState<TraceContent | null>(null);
  return (
    <>
      {cell !== null && <TraceSource key={cell} cell={cell} onContent={setContent} />}
      <TraceDrawer
        content={cell === null ? null : content}
        onClose={onClose}
        ignoreOutside={TRACE_TRIGGERS}
      />
    </>
  );
}
