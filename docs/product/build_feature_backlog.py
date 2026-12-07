#!/usr/bin/env python3
"""Generates Glidepath_Feature_Backlog_v1.1.xlsx (as-built user stories + future features).
Reverse-engineered from docs/backlog, docs/design, tier1 modules and the merged PR history.
Run: python3 docs/product/build_feature_backlog.py"""
import os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

P = {"CIO": "CIO", "MD": "MD, IT Procurement", "VPI": "VP Infrastructure & All Others", "VP": "VP (Commercial, Ops, Corporate or Infra)",
     "AN": "Financial / procurement analyst", "AD": "Admin / owner", "ALL": "Any user"}

# (module, feature, persona, want, so_that, acceptance[list], where, pr, refs)
S = []
def s(mod, feat, p, want, why, ac, where, pr, refs=""):
    S.append((mod, feat, P[p], want, why, ac, where, pr, refs))

# ---------------- Platform & foundations
M = "Platform & architecture"
s(M, "Strict three-tier architecture", "AD", "presentation, business logic and data kept in separate tiers", "the app is auditable, secure and portable to any cloud",
  ["Tier 1 imports only contract and ui packages", "Only data-access touches Postgres", "`pnpm tier-check` fails the build if a business number or tier-2 import appears in the web bundle"], "Repo / CI", "#1", "FND-01..03, ADR-001..024")
s(M, "Formula engine at golden parity", "AN", "every number computed by one engine that matches the reference model", "I can trust the app equals the audited spreadsheet model",
  ["307-node formula graph evaluates to golden_results.json within 1e-6 relative (760/760)", "Parity replay 245/245 and fuzz parity against the Python reference pass", "Slider drag re-evaluates incrementally (<10 ms), full run <50 ms"], "Tier 2 engine", "#1", "ENG-01..11, SPEC-01..03")
s(M, "Variable registry: every number is an input", "AN", "all business assumptions (194 inputs) held in a registry with min, max, default, source and confidence", "nothing is hard-coded and every assumption is editable and explainable",
  ["No business numbers in code; values live in registry and database", "Out-of-range values are clamped in the UI, rejected on import/API, warned for seed/solver origin", "Spec ids used verbatim everywhere"], "Spec / Tier 2", "#1", "VR01-VR10")
s(M, "Single write path with versioning", "AN", "every change to go through one validated changeset path", "edits are consistent, versioned, undoable and auditable",
  ["All writes use applyChangeset (version check, fork-on-write, clamp, rules, recompute)", "A stale version returns 409 with changes since", "Undo/redo and rebase supported"], "Tier 2 domain", "#1", "DOM-01..06, API-05")
s(M, "Postgres with row-level security", "AD", "each airline's data isolated at the database", "one tenant can never see another's data",
  ["Every tenant table has RLS; app role never bypasses it", "Route-level cross-tenant leak test over 3 tenants passes", "Workbooks and audit files stored in Postgres under RLS (no object store)"], "Tier 3", "#1, #6", "DATA-01..14, QA-02/03, TEN-04")
s(M, "Docker Compose deployment", "AD", "one command to run all tiers on a Mac", "the demo is reproducible and portable to cloud later",
  ["`docker compose up -d` starts seeded stack in <3 min", "Web container cannot reach the database", "Pinned-digest demo profile with ops/demo-check.sh; backup and restore scripts"], "Ops", "#1", "OPS-01..07")
s(M, "Public access via Cloudflare Tunnel and Access", "AD", "the app reachable at glidepath.wafflebot.us behind sign-in", "stakeholders can use it from anywhere without VPN",
  ["Tunnel exposes the stack; Cloudflare Access gates by email PIN", "gmail.com and infosys.com permitted", "Redirect loop with Cloudflare One Client fixed (client auth off)"], "Ops / Cloudflare", "#1, #7", "OPS-09, OPS-10")
s(M, "Neon-ready database config", "AD", "database settings via environment only with sslmode support", "we can move to Neon without code changes",
  ["DATABASE_URL, _MIGRATE and _BACKUP roles are env-only", "Migrations, seed and runtime verified with sslmode=require"], "Tier 3 / data-access", "#1", "DATA-09")
s(M, "Quality gates: e2e, visual, accessibility, performance", "AD", "automated gates on every build", "regressions are caught before the demo",
  ["Smoke, storyline, visual baselines, a11y and perf monitors run in CI", "Drag frame p95 <=16.7 ms; glass quality stays 'full'", "Desktop-fit audit at 1280x720 and 1920x1080"], "QA / CI", "#1, #3, #5", "QA-01..08, UIX-03")
s(M, "Interactive database ERD", "AN", "a zoomable diagram of the database", "I can understand the data model",
  ["Single HTML ERD generated from the schema", "Zoom and pan supported"], "docs/architecture", "#17", "DOC-01")
s(M, "Beta v1.1 badge and 57-page tutorial", "ALL", "a clearly marked beta with a prominent 'Read the tutorial first' link", "I know the app's status and can learn it quickly",
  ["Beta v1.1 badge in the shell", "Tutorial PDF opens from a large link", "README documents run, deploy and UAT"], "Top bar / landing", "#9, #15", "UAT-03")

# ---------------- Sign-in, tenants, access
M = "Access, tenants & onboarding"
s(M, "Passwordless sign-in via Cloudflare Access", "ALL", "to sign in with my email only", "I don't manage passwords",
  ["Access identity is trusted; first sign-in asks my name once", "Self-registration for allowed email domains", "Magic link and passkey (WebAuthn) routes exist as fallbacks"], "Landing", "#8", "API-02, API-03, NXT-05")
s(M, "Domain-based tenant access", "AD", "tenant visibility set by email domain in the app", "partners see only their own airline",
  ["gmail.com and infosys.com see all tenants", "bp.com maps to BP, united.com maps to United", "Rules editable on the Admin page", "Access auto-join only for ready seed tenants"], "Admin page", "#7", "NXT-04, TEN-04")
s(M, "Landing page as sign-in only", "ALL", "the root URL to open a sign-in landing then a company picker", "the entry flow is clear and secure",
  ["Root URL always opens landing", "After sign-in choose an existing tenant or create a new one", "Not-member screen when access is missing", "Stale chunk triggers a single reload"], "Landing", "#7, #16", "UAT-04, WEB-12")
s(M, "Create-your-own tenant wizard", "ALL", "a step-by-step wizard to set up my own company", "I can run Glidepath on my airline or another industry",
  ["53 client types selectable on one pane; industry detect from company name", "Optional longer path with scope audit and file uploads summarised for the build", "Review step shows time/token/$ estimate labelled 'covered by WaffleBot', never blocking", "Invites can be added"], "Landing > Create", "#6, #8, #9", "ONB-05/06, NXT-06, UAT-01..03")
s(M, "AI-built tenant ('brewing')", "ALL", "the app to draft my company's baseline and levers from public filings", "I start with a credible seed instead of a blank model",
  ["tenant.generate job: detect industry, draft seed, validate, calibrate, apply in one changeset", "Progress/ETA screen with step timers; tenant-ready mail", "Runs through Claude Code CLI on the owner's plan (OpenRouter fallback); fixture mode without a key", "Sample drafts for BP and United from public filings"], "Brewing screen", "#6, #8", "ONB-01..04, AI-01..06")
s(M, "One company per login", "AD", "the system to limit creation to one tenant per login", "usage and cost stay controlled",
  ["Enforced in tier 2; owner exempt", "Others see a 'Contact admin' mailto"], "Landing", "#16", "UAT-04")
s(M, "Tenant switcher with status", "ALL", "to switch company and see if one is still brewing", "I know which tenants are ready",
  ["Rail monogram opens switcher; status badge for brewing tenants", "Tenants shown as IATA-code monograms, no logos"], "Rail", "#6", "ONB-07")
s(M, "Team invites and People list", "AD", "to invite colleagues and see who has registered", "my team can collaborate",
  ["Invite acceptance creates membership", "People list with last seen visible to admins", "Roles enforced (viewers can read, editors write)"], "Data > Team, Admin", "#6, #8", "TEN-01, NXT-05")
s(M, "Tenant bundle export and import", "AD", "to export a tenant as a bundle and import it elsewhere with a dry run", "I can clone, back up or migrate a tenant",
  ["Digest-verified bundle without user data", "Dry-run preview, merge through changesets", "Import available from the brewing screen"], "Data > Bundle", "#6", "TEN-03, TEN-05")
s(M, "Explicit model-version upgrade", "AD", "to upgrade a tenant to a newer model version deliberately", "published versions stay frozen until I choose",
  ["Scope audit shown before upgrade", "Outputs show a recalculate chip until rerun"], "Data / Admin", "#9", "UAT-03")
s(M, "Usage page and self-hosted telemetry", "AD", "an owner-only usage view", "I know who uses what without third-party analytics",
  ["Telemetry stored in-house; /admin/usage owner-only"], "/admin/usage", "#16", "UAT-05")
s(M, "In-app Feedback to Tally", "ALL", "a Feedback button that prefills my context", "my bug reports reach the team with name, email, tenant and page",
  ["Link prefills name, email, tenant (matching dropdown text) and page", "Responses flow to the UAT Google Sheet backlog"], "Top bar", "#8", "NXT-05")

# ---------------- Shell / global layer
M = "Global shell & UX"
s(M, "Glass design system with Cruise and Daylight themes", "ALL", "a polished minimalist glass UI in dark or light", "the app is pleasant and demo-ready",
  ["Tokens-only styling; no airline logos, livery colours or typefaces", "Theme remembered per viewer", "Reduced-motion respected"], "Whole app", "#1", "UI-01..04")
s(M, "Left rail navigation (15 modules)", "ALL", "a rail to move between modules", "I find any screen in one click",
  ["Rail fits 720 px height with all modules", "Module and selection state in URL (shareable)"], "Rail", "#1, #6", "WEB-06")
s(M, "Scenario bar", "ALL", "a segmented scenario switcher (Rates, A, B, C, D, custom, solver paths)", "I compare plans and see every number animate to its new value",
  ["Presets are read-only; first edit forks a custom copy", "Scenario chips shown only on Cockpit where relevant"], "Top bar", "#1, #9", "UI-05")
s(M, "Flight strip (HUD)", "ALL", "a persistent strip with net savings, bar, gap, risk-adjusted net and EPS", "I never lose sight of the target while editing",
  ["Updates live on every change", "Hidden on Cockpit where same numbers are the hero"], "Bottom centre", "#1", "UI-06")
s(M, "Find any number (⌘K command palette)", "ALL", "to search inputs, levers, nodes, lines and screens", "I jump straight to what I want to change",
  ["Searches 194 inputs, levers, output nodes, lines, screens and study rows", "Enter focuses the control"], "Top bar / ⌘K", "#1, #14", "UI-07, WEB-07, API-08")
s(M, "Edit popover on any number", "ALL", "to click a number, edit it, see source and confidence, reset it or pin an output with a reason", "I can tweak any assumption in context",
  ["Slider within registry min/max; default and reset", "Output pins stored as overrides with reason", "'Solve for this' goal seek from the popover"], "Any number", "#1, #4", "UI-09, SRC-19")
s(M, "Trace drawer", "AN", "to see how any output is computed, with upstream chain and top drivers", "I can defend every number",
  ["Shows value, node id, formula in words, upstream and downstream", "Opens from numbers and ⌘K"], "Right drawer", "#1", "UI-18, API-08")
s(M, "Edits tray with undo/redo", "ALL", "a tray listing my changes with undo, redo, save as scenario and discard", "I experiment safely",
  ["Counter on top bar", "One changeset entry committed on slider release"], "Top bar", "#1", "UI-07, WEB-05")
s(M, "Panel pop-out to full screen", "ALL", "to expand any glass panel to full screen", "I can focus on a chart or table",
  ["Every panel with header expands; children stay mounted", "Audited across all 15 modules"], "Panel header", "#6", "POP-01/02")
s(M, "Desktop density and fit", "ALL", "every screen to fit one laptop or monitor screen without page scroll", "demos look clean",
  ["Fits 1280x720 and 1920x1080; long lists scroll in-panel", "Truncated labels have tooltips", "Phone layouts out of scope"], "All modules", "#5", "UIX-01..03")
s(M, "Math-running indicator", "ALL", "a fluid animation while solvers run", "I know complex math is in progress",
  ["Shown on every solver and Monte Carlo job with inline progress and cancel", "Rest of screen remains usable"], "Jobs / Path", "#2", "WIZ-03, WIZ-08")
s(M, "Walkthrough tour and 'Start here'", "ALL", "a guided tour and a five-minute first run", "I learn the app without a facilitator",
  ["Tour deep link ?tour=; chapters for Build, Sourcing, Plan and more", "Steps explain what each screen is for", "Start here lands on a held solver path with plain labels"], "Top bar", "#2, #4, #5", "WIZ-07/10, UIX-02/04, SRC-20")
s(M, "Designed empty, loading, error, conflict and stale states", "ALL", "clear states for every panel", "the UI never leaves me guessing",
  ["Skeletons, one-line empty states with an action, error chip with fix, stale 'recalculate' chip"], "All panels", "#1", "WEB-06/08")
s(M, "Ask the model (⌘J)", "ALL", "to ask in plain English to change inputs and run the engine", "I can explore without learning the UI",
  ["AI proposes changes, runs the engine and shows the trace", "Never invents numbers; changes land in my draft", "Opens from ask sheet and ⌘K row"], "⌘J / ask sheet", "#13", "ASK-01")

# ---------------- Cockpit
M = "Cockpit"
s(M, "Net savings gauge vs bar", "CIO", "to see net savings against the 10% CY27 target", "I know instantly whether we can reach the bar",
  ["Gauge shows net, bar (~$143M gross) and gap", "Notches carry $M", "Net = savings minus one-time, stated on screen"], "Cockpit", "#1, #5", "MOD-01")
s(M, "CY26 to CY27 bridge", "CIO", "a bridge from CY26 run-rate to CY27 spend", "I see growth absorbed and savings applied",
  ["Waterfall fills its panel; ~$43M growth shown"], "Cockpit", "#1", "MOD-01, UI-13")
s(M, "Your inputs hero controls", "MD", "hero dials for target, outside funding and headcount", "I steer the plan live",
  ["Steppers fit columns", "Outside funding share dial default 50%"], "Cockpit", "#1", "MOD-01")
s(M, "VP rings", "CIO", "four rings showing each VP's gap to target", "I see who is on the hook",
  ["Rings for Commercial, Ops, Corporate, Infra & All Others", "Click opens VP detail"], "Cockpit", "#1", "MOD-02")
s(M, "Shareholder tile", "CIO", "EPS and share price impact of the plan", "I connect IT savings to shareholder value",
  ["Balanced = +$0.09 EPS / +$1.05 share (2027) in seed"], "Cockpit", "#1", "MOD-02")
s(M, "Odds tile", "CIO", "probability that the plan clears the bar and why odds are low", "I understand risk",
  ["Monte Carlo odds with plain explanation", "Run 2,000 trials from empty state"], "Cockpit", "#1, #5", "MOD-02")
s(M, "Fastest path panel", "MD", "the six best moves to reach the bar", "I know where to act first",
  ["Six moves listed at 1080p", "'Show me a path' lands on the held path"], "Cockpit", "#1, #5", "MOD-02, UIX-04")
s(M, "Savings quality waterfall", "CIO", "gross savings broken into hard/soft, recurring/one-time, opex/capex and budget-reducing vs avoidance", "I know how much is real cash reduction",
  ["Cascade from gross to bankable net; fourth Cockpit row", "Per-lever shares editable via applyChangeset with defaults as data", "Quality row per lever in the Lever studio"], "Cockpit, Levers", "#12", "SQW-01")
s(M, "Net after lever overlap", "AN", "net savings adjusted for lever interactions", "double counting is removed",
  ["Adjusted net shown on Cockpit", "Interaction measure from engine and tenant overlap data"], "Cockpit", "#12", "LIX-01")

# ---------------- Wizard
M = "Build wizard"
s(M, "Four-step guided build", "MD", "a wizard: pick levers, tune, set policy, see final savings vs bar", "I build a plan without expertise",
  ["Frame, stepper and running-total tape", "Step 3 settings, step 4 result with optimizer", "Store is frozen per run for reproducibility"], "Build", "#2", "WIZ-01..13")
s(M, "Monthly savings panel and odds in wizard", "MD", "a monthly savings curve and odds at the end", "I see timing and risk of my plan",
  ["Monthly panel and odds on result step"], "Build > step 4", "#2", "WIZ-06")

# ---------------- Baseline
M = "Baseline"
s(M, "Treemap of baseline by pool, domain and VP", "AN", "a treemap of the ~$1,008M normalized baseline", "I see where the money sits",
  ["415 lines; ~$885M opex and ~$124M capex; ~21% locked", "Group by pool, domain or VP"], "Baseline", "#1", "MOD-03, UI-14")
s(M, "Line table with inline editing", "AN", "to edit line amount, category, vendor, addressability, confidence and capex share inline", "I correct the baseline quickly",
  ["Edits flow through applyChangeset", "Baseline follows Cockpit in the rail", "Percent-point units shown correctly"], "Baseline", "#1, #9", "MOD-03, UAT-02")
s(M, "Editable org map by VP", "CIO", "to edit which VP owns each cost line", "targets follow my org chart",
  ["Ownership matrix with bars summing to 100% per row", "Validation error names offending row"], "VPs > Ownership", "#1", "MOD-05, UI-11")
s(M, "Baseline soft lock notice", "AN", "a notice when I edit the shared baseline while others are editing", "we don't overwrite each other",
  ["Soft lock banner; no hard tenant lock"], "Baseline / shell", "#11", "MUS-01")

# ---------------- Levers
M = "Levers"
s(M, "Lever studio with 17 levers", "MD", "to see 17 levers by family with parameters, timing and confidence", "I understand what each lever gives",
  ["61 lever inputs editable", "In-year, run-rate, one-time and monthly curve", "On/off per lever"], "Levers", "#1", "MOD-04, UI-17")
s(M, "Savings pie and categories", "CIO", "levers grouped by family with a savings pie", "I see composition of savings",
  ["Pie and category grouping"], "Levers", "#1", "MOD-04")
s(M, "Lever interaction matrix", "AN", "an overlap matrix with an editable dial per pair", "I prevent double counting",
  ["Pair dial writes through applyChangeset", "Illustrative defaults stored as data"], "Levers > Interactions", "#12", "LIX-01")
s(M, "Scenario presets and custom scenarios", "MD", "Rates, A, B, C, D presets and my own copies", "I compare strategies",
  ["Five scenarios in seed; Balanced ~$119M net at 50% outside funding; full stretch ~$167M"], "Scenario bar", "#1", "DOM-04")

# ---------------- VPs
M = "VPs"
s(M, "VP targets net of own growth", "CIO", "VP targets proportional to addressable spend net of each VP's cost growth", "targets feel fair",
  ["Target method selectable", "Four VP cards show outlay, target, bar, net, gap"], "VPs", "#1", "MOD-05")
s(M, "Shared infrastructure chargeback", "VPI", "shared infra savings credited back to VPs by usage", "the VP who enables savings gets credit",
  ["Chargeback panel and shared pools editable"], "VPs", "#1", "MOD-05")
s(M, "All-VP feasible plan", "CIO", "a solver plan that makes every VP feasible", "no VP is left behind",
  ["Binding constraints and shadow prices shown"], "VPs", "#1", "SOL-05")
s(M, "One-time cost outside funding", "CIO", "to set what share of transition cost is funded outside IT", "the net reflects real IT budget impact",
  ["Dial default 50%"], "Cockpit / VPs", "#1", "")

# ---------------- Path / solvers
M = "Path & solvers"
s(M, "Goal, objective and constraints", "MD", "to set a goal, objective and constraints and run the solver", "I get the least risky route to the bar",
  ["Result lists ranked moves, risk, one-time cost and P(clear)", "Result lands as a solver scenario"], "Path", "#1", "MOD-06, SOL-04")
s(M, "Scenario blend C to D", "MD", "to blend between two scenarios", "I find a middle path",
  ["Blend slider and result"], "Path", "#1", "SOL-03")
s(M, "GCC hiring-capacity constraint", "VP", "a toggle for 'what if the GCC can't hire?'", "I test offshore dependency",
  ["Toggle changes constraint and rerun"], "Path", "#1", "MOD-11")
s(M, "Savings vs risk frontier", "CIO", "a Pareto frontier of savings vs risk", "I choose a risk appetite",
  ["Epsilon-constraint sweep; points capped at registry max so they save", "Save as scenario"], "Path", "#4, #6", "SOL-09, SRC-12/13")
s(M, "Tornado sensitivity", "AN", "a tornado of the most sensitive inputs", "I know which assumptions matter",
  ["Ranked bars by category"], "Path", "#1", "SOL-07")
s(M, "Stress presets and editable shocks", "AN", "preset stress tests with editable shock sizes", "I test the plan under adverse conditions",
  ["Shock catalog from tier 2", "Risk-adjusted deltas"], "Plan > Stress", "#4", "SOL-08, SRC-18")
s(M, "Goal seek and breakeven table", "AN", "to know the value each lever needs to break even", "I judge feasibility",
  ["Breakeven table with best values"], "Plan > Breakeven", "#1, #4", "SOL-02")
s(M, "Capacity limit on change", "VP", "a resource calendar of scarce roles as an optimizer constraint", "the plan is staffable in 2027",
  ["Capacity panel in Plan; wave plan shows slips"], "Plan > Capacity", "#13", "CAP-01")
s(M, "'Why not?' explainer", "MD", "to force a decision and see the cost of the alternative", "I understand why the solver chose what it did",
  ["Available on Path, Wave plan and Bad-year plan", "Alternative saved to draft"], "Path / Plan / Quant", "#11", "WHY-01")
s(M, "Solver jobs with progress and cancel", "ALL", "long runs as background jobs with progress and cancel", "the UI stays responsive",
  ["pg-boss worker; results cached by scenario hash; relayed over WebSocket"], "Jobs", "#1", "JOB-01..04")

# ---------------- Quant lab
M = "Quant lab"
s(M, "Live run tape", "AN", "a live log of solver iterations", "I see what the solver is doing",
  ["Bounded trace events from every solver"], "Quant", "#6", "QNT-01")
s(M, "CVaR efficient frontier", "AN", "a CVaR frontier over lever intensities with save as scenario", "I pick plans by tail risk",
  ["Sequential linearisation with cutting-plane LP"], "Quant", "#6", "QNT-02")
s(M, "Sobol sensitivity indices", "AN", "variance-based sensitivity with confidence intervals", "I rank drivers rigorously",
  ["Saltelli/Jansen with bootstrap CIs"], "Quant", "#6", "QNT-03")
s(M, "Bad-year plan", "CIO", "a plan optimised for a bad year (CVaR cap on worst 5%)", "the commitment holds even in downturns",
  ["Stochastic over ~5,000 futures", "AA seed: best plan lifts worst-5% avg $35.6M to $48.6M"], "Quant", "#11, #14", "CNF-01")
s(M, "Worst-case (robust) plan", "CIO", "a min-max plan over a drawn uncertainty set", "I have a plan that holds in the worst case",
  ["Set chips and steppers; compare table; 'Use this plan' and 'In plan'"], "Plan / Quant", "#14", "RMO-11")
s(M, "Target confidence test", "CIO", "probability per savings level with top drivers", "I know how confident to be",
  ["Exceedance curve; top drivers (slippage, vendor pushback)"], "Quant", "#11", "CNF-01")

# ---------------- Sourcing & plan
M = "Sourcing"
s(M, "Vendor spend cube", "MD", "spend by vendor, tower and category", "I see concentration",
  ["~1,800 apps, 6 preferred SIs plus long tail"], "Sourcing", "#4", "SRC-06/11")
s(M, "Renewal calendar and timeline", "MD", "contract end dates, notice dates, locked spend and bar month on a timeline", "I never miss a notice window",
  ["Editable cut, notice days; locked spend flagged (e.g. Sabre)"], "Sourcing > Renewals", "#4, #12", "SRC-08, CRT-01")
s(M, "Renewal plan optimizer", "MD", "a solver that sequences renegotiations to hit target soonest", "I hit the bar earlier",
  ["Contract terms (ETF, locked) in seed"], "Sourcing > Renewals", "#12", "CRT-01")
s(M, "Should-cost benchmark gap", "MD", "contract rates vs benchmark percentiles", "I negotiate with evidence",
  ["Percentile editable"], "Sourcing > Benchmarks", "#4", "SRC-09")
s(M, "Vendor consolidation optimizer", "MD", "consolidation with concentration cap and vendor floor", "I reduce vendors safely",
  ["Services pools; POST consolidation"], "Sourcing", "#4", "SRC-10")
s(M, "Sourcing strategy simulator", "MD", "to simulate strategies (6 to 3 SIs, tower to GCC, rebid)", "I see savings, transition, dual-run and risk over 3 years",
  ["Strategy cards, table, compare and recipe to lever map"], "Sourcing > Strategy lab", "#13", "SSS-01")
M = "Plan"
s(M, "Lever business case", "AN", "NPV, payback, IRR and ROI per lever", "I prioritise by return",
  ["GET plan/business-case"], "Plan", "#4", "SRC-16/17")
s(M, "Wave planner", "VP", "start months under a one-time cap and launch capacity", "implementation is sequenced realistically",
  ["Runs as solver job"], "Plan", "#4", "SRC-14/15")

# ---------------- Market
M = "Market"
s(M, "IT net to market-cap trace", "CIO", "a trace from IT net savings to EPS, price and market cap", "I tell the shareholder story",
  ["91 corporate drivers; fuel equivalent; multiple editable"], "Market", "#1", "MOD-08")
s(M, "Market data refresh", "AD", "to refresh share price and fuel outlook", "the demo uses current data",
  ["Data as of 2026-11-22; refresh route available"], "Market", "#1", "API-11")

# ---------------- Excel
M = "Excel"
s(M, "Excel export from app template", "AN", "to export scenarios to a workbook with an app-defined template", "my team can work offline",
  ["Sheets from excel_template.json; export snapshot stamped"], "Excel", "#1", "XL-01/02")
s(M, "Excel import with three-way diff", "AN", "to re-import and see deltas, conflicts and validation before applying", "offline edits come back safely",
  ["Three-way diff; foreign files two-way", "Unchanged re-import passes", "Lands as one changeset in my draft"], "Excel", "#1, #11", "XL-03..09, MOD-09")

# ---------------- Studies / benchmarks
M = "Infra modeling studies"
for nm, d, ac in [
 ("Devices", "device lifecycle study (buy, lease, DaaS, spares)", ["Dumbbell result rows; hands rate to L14"]),
 ("Licences", "licence entitlement study (harvest, downgrade, rebundle, metric)", ["Waterfall result; compliance gap; renewals; hands rate to L10"]),
 ("Network", "network design study (carrier sets, hub core, at-risk sites)", ["Site map result; hands rate to L13"]),
 ("Leaseback", "asset leaseback study (sell, hold, leaseback; covenant headroom)", ["Cash target; EBITDAR-basis leverage; carve-out column"]),
 ("Footprint", "delivery footprint study (hires and reductions per role family and location)", ["Attrition, wage inflation, talent, time zone limits; GCC path"]),
]:
    s(M, nm + " study", "VPI", "a " + d, "I quantify the lever with my own data",
      ac + ["Runs on sample or pinned data; stale data refused", "Four-step flow with plan rows and 'Use sample'"], "Studies > " + nm, "#14", "STU-01")
s(M, "Study data summary, Excel round trip and reconciliation", "AN", "grouped data per study with Excel download/upload and deltas", "I load my own inventory and reconcile to baseline",
  ["Grouped summary (e.g. devices by model with NBV, residual, depreciation)", "Reconciliation to baseline", "Counts only stored; raw file deleted"], "Studies > Data", "#16", "UAT-06..10, INV-01")
s(M, "Per-study 'In plan' toggle", "VPI", "to switch each study into or out of the plan", "studies influence totals only when I choose",
  ["Default off; Plan step on home; Cockpit chip and Levers mark"], "Studies", "#14, #16", "STU-01")
M = "Benchmarks"
s(M, "Sourced benchmark library", "AN", "a filterable table of sourced benchmarks with confidence", "I support assumptions with sources",
  ["~1,300 rows (AWS, Azure, BLS, GSA); global with tenant overrides", "Same-unit comparison"], "Benchmarks", "#6, #10", "BMK-01..04, TCO-01")
s(M, "FTE fully loaded and contingent rate cards", "AN", "FTE loaded costs and a ~400-rate contingent card", "labour assumptions are benchmarked",
  ["US, Canada, Mexico, India; derived rates flagged", "Taxonomy of 15 L1 categories"], "Benchmarks", "#10", "TCO-01")

# ---------------- Scenario builder / journal
M = "Scenario builder"
s(M, "Recipe-based scenario builder", "MD", "to build a scenario from recipe sliders with live preview", "I author scenarios without editing inputs",
  ["Preview without writing; save as custom; compare 2-4 scenarios"], "Builder", "#6", "SCN-01..03")
M = "Journal & collaboration"
s(M, "Per-user drafts and publish", "AN", "personal drafts and an explicit publish", "I don't overwrite others",
  ["Fork on write to shared/foreign scenarios", "Picker groups drafts, shared and others", "Publish and make-draft routes"], "Scenario picker", "#11", "MUS-02")
s(M, "Conflict card", "AN", "a card with keep mine / take theirs on stale save", "no silent last-writer-wins",
  ["409 classified safe merge vs overlap", "Queue rejects with the conflict"], "Shell", "#11", "MUS-01")
s(M, "Presence avatars", "ALL", "to see who else is editing", "I avoid collisions",
  ["Per-tenant presence from live sessions"], "Top bar", "#11", "MUS-01")
s(M, "Decision journal", "CIO", "every run saved with who, assumptions and result", "I have an audit trail of decisions",
  ["Timeline, compare, restore as draft", "Insights: challenged assumptions, always-off levers, plan drift", "Save run control"], "Journal", "#11", "MUS-03")
M = "Reliability"
s(M, "Backup and restore", "AD", "scripts to back up and restore the database", "data is recoverable",
  ["ops/backup.sh, restore.sh; BYPASSRLS backup role"], "Ops", "#1", "OPS-07")

# ======================= Future features
F = []
def f(src, ref, mod, feat, p, want, why, ac, pri, cx, dep="", note=""):
    F.append((src, ref, mod, feat, P[p], want, why, ac, pri, cx, dep, note))
A = "Approved backlog (not built)"; U = "Requested by owner (2026-12-07)"; G = "Suggestion"
f(A, "#6", "Reporting", "Board readout PPT export", "CIO", "to export a six-page board deck traced to live numbers", "I brief the board without rebuilding slides",
  ["Deck regenerates from the current scenario", "Every figure links to its trace node", "Tenant monogram branding, no logos"], "P1", "M", "", "Highest demo/value ratio")
f(A, "#10", "Quant lab", "Real options on lever timing", "AN", "least-squares Monte Carlo valuing wait/scale/abandon per lever", "I get a staged plan",
  ["Per-lever option value shown (e.g. 'deferring lever 9 worth $4M')", "Staged plan saves as scenario"], "P3", "L")
f(A, "#12", "Sourcing", "Vendor rebid timing (optimal stopping)", "MD", "monthly dynamic programming per contract", "I know when to trigger each rebid",
  ["Rebid trigger per vendor", "Integrates with renewal timeline"], "P2", "L", "CRT-01")
f(A, "#13", "Market", "Regime-switching cost forecasts", "AN", "hidden Markov model per cost pool", "the ~$43M growth carries a probability",
  ["Regime probabilities per pool", "Feeds odds and bad-year plan"], "P3", "L")
f(A, "#18", "Org", "Spans-and-layers re-org solver", "CIO", "an org-tree search for target spans and layers", "I explore re-org options with minimum severance",
  ["Constraints: skills, critical roles, location rules", "What-if tool, not a recommender; HR data access-controlled"], "P3", "XL", "", "Sensitive HR data")
f(A, "#19", "Data", "Document reader builds baseline", "AN", "to extract invoices, SOWs, rate cards and licence PDFs to the taxonomy", "baseline building is fast and evidence-based",
  ["Flags duplicates, above-card rates and silent auto-renewals", "Source citation per line"], "P2", "XL", "AI provider")
f(A, "#23", "Plan", "Demand shaping via chargeback pricing", "VPI", "a price-elasticity model of business demand", "chargeback rates cut waste without starving priority work",
  ["Elasticity per service (storage, reports, environments, devices)", "Recommended rate with sensitivity"], "P3", "L")
f(A, "#29", "Sourcing", "Contract price escalator modelling", "MD", "CPI/fixed escalators modelled per contract", "baseline growth and renewals reflect contractual uplifts",
  ["Escalator type and cap per contract", "Feeds CY27 growth and renewal plan"], "P2", "M", "CRT-01")
f(A, "#14 (optional)", "Sourcing", "Negotiation rehearsal", "MD", "to simulate multi-round negotiations against modelled vendors", "I rehearse before sitting down",
  ["Reinforcement-learning planner; clearly a rehearsal tool not a forecast"], "P3", "XL")
f(A, "#25 (optional)", "Plan", "Project portfolio pruning", "CIO", "stop/pause/shrink in-flight projects", "I fund savings by cutting low-value work",
  ["Knapsack with dependencies"], "P3", "L")
f(A, "#26 (optional)", "Plan", "Data centre exit wave planner", "VPI", "constraint scheduling of DC exit", "dual-running cost is minimised",
  ["Cost per slipped month shown"], "P3", "L")
f(A, "#27 (optional)", "Sourcing", "Vendor health and concentration risk", "MD", "vendor health as an optimizer penalty", "consolidation avoids fragile vendors",
  ["Health score input; penalty in consolidation solver"], "P3", "M")
f(A, "#28 (optional)", "Org", "Carve-out / acquisition IT model", "CIO", "TSA, clone/migrate, stranded cost and synergy timing", "I size M&A IT impact",
  ["Scenario with TSA schedule and stranded cost"], "P3", "XL")
f(A, "#30 (optional)", "Data", "Shadow IT detection", "AN", "to detect shadow IT spend from card/expense data", "uncontrolled spend is found",
  ["Heuristics on vendor names; add to baseline as candidates"], "P3", "L")
f(U, "#31", "Ask the model", "Data copilot", "ALL", "to ask read-only tenant data questions like 'how many devices?' in ⌘J", "I get answers without navigating",
  ["Read-only tenant-scoped data tools", "Answers cite source rows; never invents numbers", "Respects RLS and role"], "P1", "M", "ASK-01")
f(U, "TCO phase 2", "Baseline", "Asset/inventory importer", "AN", "to upload an asset and inventory file (apps, EUC, hardware, DC)", "TCO is built on real assets",
  ["Generic importer reused by wizard upload step", "Asset sheet in Excel template"], "P1", "L", "TCO-01")
f(U, "TCO phase 2", "Baseline", "P&L and TCO views beside cash", "CIO", "P&L (opex+D&A) and TCO views reconciled to cash baseline", "I see total cost without changing the 10% cash target",
  ["Basis dial; reconciles to $1,008M cash", "Outside-CIO costs as memo layer"], "P1", "L", "Asset importer")
f(U, "Platform", "Platform", "Neon database move", "AD", "to run on Neon", "hosting is managed and portable",
  ["Env-only switch", "R2 only for backups"], "P2", "M", "DATA-09", "Deferred by owner")
f(U, "Studies", "Studies", "'Back to sample' button", "AN", "to revert a study to its sample data", "I recover from a bad upload",
  ["One click restores sample; deltas shown"], "P1", "S", "", "Known gap")
f(U, "Studies", "Studies", "Fuller licence sample coverage", "AN", "the licence sample to cover more than 40% of software spend", "the study is representative",
  ["Coverage >=80% of software spend"], "P2", "M", "", "Known gap")
f(U, "Platform", "Access", "Cloudflare allow-list for bp.com and united.com", "AD", "partner domains permitted at Access", "partners can sign in",
  ["Access policy includes domains"], "P2", "S", "", "Deferred by owner")
f(G, "S1", "Realisation", "Savings realisation tracker (plan vs actuals)", "CIO", "to load monthly actuals against plan", "I see slippage early",
  ["Variance by lever and VP", "Feeds journal insights"], "P1", "L")
f(G, "S2", "Reporting", "One-page PDF/PNG export of any panel or scenario", "MD", "to export what I see", "I share quickly",
  ["Branded with tenant monogram"], "P2", "S")
f(G, "S3", "Collaboration", "Comments and annotations on numbers", "ALL", "to comment on any node", "decisions are discussed in context",
  ["Threads per node; mention teammates"], "P2", "M")
f(G, "S4", "Alerts", "Renewal notice email alerts", "MD", "emails before notice windows", "no window is missed",
  ["Configurable lead time", "Uses mailer"], "P2", "S", "CRT-01")
f(G, "S5", "Access", "SSO (SAML/OIDC) and role-based approvals", "AD", "enterprise sign-in and publish approvals", "AA security accepts the tool",
  ["Roles: viewer, editor, approver", "Approval before baseline publish"], "P2", "L")
f(G, "S6", "Platform", "Public API and webhooks", "AN", "REST and webhooks for runs and results", "I integrate with BI and ERP",
  ["Token auth; tenant-scoped"], "P3", "M")
f(G, "S7", "Platform", "Multi-currency and FX scenarios", "AN", "FX as a dial for non-USD spend", "global vendors are modelled correctly",
  ["FX in stress presets"], "P2", "M")
f(G, "S8", "Sourcing", "AI negotiation brief", "MD", "an AI brief for each renewal", "I walk in prepared",
  ["Cites benchmark gap and contract terms (SRC-23 stub exists)"], "P2", "M", "Benchmarks")
f(G, "S9", "Quant lab", "Sobol panel promoted to Path and Cockpit", "CIO", "sensitivity shown where I decide", "I see the biggest drivers at a glance",
  ["Compact tile on Cockpit"], "P3", "S")
f(G, "S10", "Quality", "Scheduled automated backups and restore drill", "AD", "nightly backups to R2 with a restore test", "data loss is avoided",
  ["Retention policy; alert on failure"], "P1", "S", "Neon move")
f(G, "S11", "UX", "In-app contextual help and glossary", "ALL", "hover help and a glossary", "I understand terms like CVaR or addressability",
  ["Plain-language definitions"], "P2", "S")
f(G, "S12", "Accessibility", "Keyboard-only and screen-reader pass", "ALL", "full keyboard operation", "the app is accessible",
  ["WCAG 2.1 AA audit passes"], "P2", "M")

# ======================= write workbook
wb = Workbook()
NAVY = "1F2A44"; hdr = PatternFill("solid", fgColor=NAVY); hf = Font(bold=True, color="FFFFFF", name="Calibri")
thin = Side(style="thin", color="D0D5DD"); bd = Border(top=thin, bottom=thin, left=thin, right=thin)
wrap = Alignment(wrap_text=True, vertical="top")

def sheet(ws, headers, rows, widths):
    ws.append(headers)
    for c in ws[1]:
        c.fill = hdr; c.font = hf; c.alignment = Alignment(wrap_text=True, vertical="center"); c.border = bd
    for r in rows: ws.append(r)
    for row in ws.iter_rows(min_row=2):
        for c in row: c.alignment = wrap; c.border = bd
    for i, w in enumerate(widths, 1): ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "C2"; ws.auto_filter.ref = ws.dimensions; ws.row_dimensions[1].height = 30

ws0 = wb.active; ws0.title = "README"
ws1 = wb.create_sheet("1 Shipped v1.1"); ws2 = wb.create_sheet("2 Future features")

rows1 = []
for i, (mod, feat, per, want, why, ac, where, pr, refs) in enumerate(S, 1):
    rows1.append((f"US-{i:03d}", mod, feat, per, f"As a {per}, I want {want} so that {why}.",
                  "\n".join(f"• {a}" for a in ac), "Shipped (v1.1)", where, pr, refs))
sheet(ws1, ["ID", "Epic / module", "Feature", "Persona", "User story", "Acceptance criteria", "Status", "Where in app", "Related PR", "Backlog / item refs"],
      rows1, [9, 22, 30, 24, 60, 60, 14, 22, 12, 22])
rows2 = []
for i, (src, ref, mod, feat, per, want, why, ac, pri, cx, dep, note) in enumerate(F, 1):
    rows2.append((f"FF-{i:03d}", src, ref, mod, feat, per, f"As a {per}, I want {want} so that {why}.",
                  "\n".join(f"• {a}" for a in ac), pri, cx, dep, "Under consideration", note))
sheet(ws2, ["ID", "Source", "Backlog ref", "Epic / module", "Feature", "Persona", "User story", "Acceptance criteria", "Priority (P1 high - P3 low)", "Complexity (S/M/L/XL)", "Depends on", "Status", "Notes"],
      rows2, [9, 24, 12, 16, 30, 24, 60, 55, 12, 12, 16, 18, 22])
dv = DataValidation(type="list", formula1='"P1,P2,P3"'); ws2.add_data_validation(dv); dv.add(f"I2:I{len(rows2)+1}")
dv2 = DataValidation(type="list", formula1='"S,M,L,XL"'); ws2.add_data_validation(dv2); dv2.add(f"J2:J{len(rows2)+1}")

readme = [
 ["Glidepath feature backlog, beta v1.1"],
 ["Generated 2026-12-07 from the as-built repository (docs/backlog, docs/design, tier 1 modules, merged PRs #1-#17). Stories are reverse-engineered, not the original requirements."],
 [""],
 ["Tab 1 'Shipped v1.1'", f"{len(rows1)} user stories for features live in v1.1. Status 'Shipped (v1.1)'."],
 ["Tab 2 'Future features'", f"{len(rows2)} candidates: approved backlog items not built, owner requests, and items flagged 'Suggestion'."],
 [""],
 ["Personas", "CIO; MD, IT Procurement; VP Infrastructure & All Others; VP (any); Financial / procurement analyst; Admin / owner; Any user."],
 ["Priority / complexity", "Proposed values for discussion, not commitments. S = days, M = ~1-2 weeks, L = several weeks, XL = quarter-scale."],
 ["Related PR", "GitHub PR numbers in ghatk047/glidepath. Backlog refs use the item ids in docs/backlog."],
 ["Regenerate", "python3 docs/product/build_feature_backlog.py"],
]
for r in readme: ws0.append(r)
ws0["A1"].font = Font(bold=True, size=16, color=NAVY)
ws0.column_dimensions["A"].width = 28; ws0.column_dimensions["B"].width = 110
for row in ws0.iter_rows(min_row=2):
    for c in row: c.alignment = wrap
for r in (4,5,7,8,9,10): ws0.cell(r,1).font = Font(bold=True)

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Glidepath_Feature_Backlog_v1.1.xlsx")
wb.save(out); print(out, len(rows1), len(rows2))
