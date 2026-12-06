# charts/cascade

Waterfall of a gross figure down to a net one (SQW-01 savings quality): a level bar, reductions, a result
bar that may stack (`parts`: opex / capex), and an optional dashed reference line (the bar to clear).
Import as `@glidepath/ui/charts/cascade`.

```tsx
<Cascade label="Savings quality" steps={steps} reference={{ value: bar, label: 'Bar' }} onStep={(s) => s.cell && trace(s.cell)} />
```

- Presentational: each bar runs from `y(from)` to `y(to)` on a linear scale from 0 to the highest extent or
  reference; `value` is only the direct label. Nothing is summed or netted here.
- `tone` (`total`, `soft`, `avoid`, `once`, `hard`) picks the token colour; the stacked `capex` part is a
  translucent overlay of the bar. Dotted connectors join the bars at each step's `to`.
- Accessibility: the SVG is a named `group`; every bar and the reference line is an `img` with a name and a
  `<title>`. With `onStep`, bars that carry a `cell` become keyboard buttons.
- CSS is generated from tokens (`styles.ts`) and injected with a hoisted `<style href precedence>`.
