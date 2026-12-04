# QNT · Quant-style transparent solvers

Feature 5. New pure solvers in the spirit of a quant desk, each streaming a trace of its number crunching (iterations, objective, constraint residuals, samples drawn, convergence) that tier 1 renders live: a CVaR efficient frontier over lever intensities (Monte Carlo scenarios, Pareto set of net vs tail risk), Sobol variance decomposition of net savings, and a transparent run log for the existing min-risk solver. G5 numbers stay unchanged.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| QNT-01 | solvers: trace protocol (iteration log) for every solver | M6 | opus/high | S | SOL-01, NXT-02 |
| QNT-02 | solvers: CVaR efficient frontier over lever intensities | M6 | opus/xhigh | M | QNT-01 |
| QNT-03 | solvers: Sobol sensitivity indices (Saltelli/Jansen) | M6 | opus/xhigh | M | QNT-01 |
| QNT-04 | server: jobs and routes for cvar_frontier and sobol with live trace | M6 | sonnet/high | S | QNT-02, QNT-03 |
| QNT-05 | UI: Quant lab module | M6 | opus/high | M | QNT-04, POP-01 |

## QNT-01 · solvers: trace protocol (iteration log) for every solver

```yaml
id: QNT-01
title: "solvers: trace protocol (iteration log) for every solver"
epic: QNT
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [SOL-01, NXT-02]
tier: 2
package: "tier2-logic/solvers"
contract: "SolverTrace events via progress callback"
inputs:
  - "tier2-logic/solvers/src/progress.ts"
  - "tier2-logic/solvers/src/min-risk.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "trace events {iter, objective, bestSoFar, constraints[], note} emitted at bounded rate by min-risk, blend, Monte Carlo (test)"
  - "results unchanged: G5 acceptance numbers identical (test)"
gates: [G2, G5]
size: S
notes: "Pure; no IO."
```

## QNT-02 · solvers: CVaR efficient frontier over lever intensities

```yaml
id: QNT-02
title: "solvers: CVaR efficient frontier over lever intensities"
epic: QNT
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [QNT-01]
tier: 2
package: "tier2-logic/solvers/src/quant"
contract: "solve('cvar_frontier')"
inputs:
  - "docs/spec/solvers.json"
  - "tier2-logic/solvers/src/min-risk.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "seeded Monte Carlo scenario set; for each of K risk budgets maximise expected net subject to CVaR95 ≤ budget (Rockafellar–Uryasev LP or projected gradient) (test on a toy problem with known optimum)"
  - "returns frontier points with lever mix, E[net], VaR95, CVaR95 and the dominated/efficient flag (test)"
  - "deterministic for a seed; bounds from the registry (test)"
gates: [G2]
size: M
notes: ""
```

## QNT-03 · solvers: Sobol sensitivity indices (Saltelli/Jansen)

```yaml
id: QNT-03
title: "solvers: Sobol sensitivity indices (Saltelli/Jansen)"
epic: QNT
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: xhigh
depends_on: [QNT-01]
tier: 2
package: "tier2-logic/solvers/src/quant"
contract: "solve('sobol')"
inputs:
  - "tier2-logic/solvers/src/tornado.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "first-order and total indices for the top inputs using Saltelli sampling with Jansen estimators and bootstrap CIs (test against Ishigami function within tolerance)"
  - "uses engine batch mode on the tenant model (test)"
gates: [G2]
size: M
notes: ""
```

## QNT-04 · server: jobs and routes for cvar_frontier and sobol with live trace

```yaml
id: QNT-04
title: "server: jobs and routes for cvar_frontier and sobol with live trace"
epic: QNT
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [QNT-02, QNT-03]
tier: 2
package: "tier2-logic/server/src/routes/solver, tier2-logic/server/src/compose"
contract: "existing /solver-runs routes with problems cvar_frontier, sobol; trace over job progress"
inputs:
  - "tier2-logic/server/src/routes/solver"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "jobs run in the worker, trace events relayed to the job progress stream (pg test)"
  - "results cached by params hash incl. tenant (test)"
gates: [G2, G7]
size: S
notes: ""
```

## QNT-05 · UI: Quant lab module

```yaml
id: QNT-05
title: "UI: Quant lab module"
epic: QNT
milestone: M6
priority: must
status: todo
stream: C
model: opus
effort: high
depends_on: [QNT-04, POP-01]
tier: 1
package: "tier1-presentation/web/src/modules/quant"
contract: "module 'quant'"
inputs:
  - "tier1-presentation/web/src/modules/path (pattern)"
  - "tier1-presentation/ui/src/compute/ComputeFlow.tsx"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "frontier scatter (E[net] vs CVaR) with the current plan marked, click a point to see its lever mix and save it as a scenario (component test)"
  - "Sobol bars with first-order and total indices and CIs (test)"
  - "live run tape: streaming trace rows, iteration counter, objective sparkline, samples/sec (test)"
  - "fits 1280×720 and 1920×1080 (audit)"
gates: [G1, G2, G12]
size: M
notes: ""
```
