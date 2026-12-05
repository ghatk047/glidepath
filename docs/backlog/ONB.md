# ONB · Landing page, onboarding wizard and LLM-brewed tenant data

Feature 1. A generic hero landing page for the product (no airline branding), then a TurboTax-style step-by-step wizard: client type, company name, industry auto-detect, a few prepopulating questions (size, regions, cloud mix, sourcing model), and the custodian's invite list (any number of emails; each gets an email and signs in with the magic link). On submit the tenant is created with status `brewing`; the worker runs `tenant.generate` (OpenRouter LLM, fixed steps, typed outputs) that drafts and applies the tenant's data, then flips it to `ready` and emails the custodian.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| ONB-01 | ai: OpenRouter model client behind ModelClient; key optional | M6 | opus/high | M | AI-01 |
| ONB-02 | worker: tenant.generate job (detect industry, draft seed, validate, apply, ready) | M6 | opus/high | M | ONB-01, TEN-02 |
| ONB-03 | server: onboarding, industry detect, invites and status routes | M6 | sonnet/high | M | TEN-02, ONB-04, NXT-02 |
| ONB-04 | Mailer: pluggable provider (smtp, log, memory) and invite + ready templates | M6 | sonnet/medium | S | API-01 |
| ONB-05 | UI: landing hero page | M6 | opus/high | M | NXT-02 |
| ONB-06 | UI: TurboTax-style onboarding wizard | M6 | opus/high | M | ONB-05, ONB-03 |
| ONB-07 | UI: brewing screen and tenant switcher status | M6 | sonnet/high | S | ONB-06 |

## ONB-01 · ai: OpenRouter model client behind ModelClient; key optional

```yaml
id: ONB-01
title: "ai: OpenRouter model client behind ModelClient; key optional"
epic: ONB
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [AI-01]
tier: 2
package: "tier2-logic/ai"
contract: "OpenRouterModelClient implements ModelClient; AiEnvSchema"
inputs:
  - "tier2-logic/ai/src/client.ts"
  - "tier2-logic/ai/src/step.ts"
  - "tier2-logic/ai/src/config.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "OPENROUTER_API_KEY, OPENROUTER_MODEL, OPENROUTER_BASE_URL env; ANTHROPIC_API_KEY no longer required when the provider is openrouter (config test)"
  - "structured output via response_format json_schema, parsed with the step's zod schema; retries on 429/5xx (fake transport test)"
  - "audit files written per call; key never in logs or errors (test)"
  - "no test needs a key or network"
gates: [G1, G2]
size: M
notes: "Verify OpenRouter request/response shape against its docs before coding."
```

## ONB-02 · worker: tenant.generate job (detect industry, draft seed, validate, apply, ready)

```yaml
id: ONB-02
title: "worker: tenant.generate job (detect industry, draft seed, validate, apply, ready)"
epic: ONB
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [ONB-01, TEN-02]
tier: 2
package: "tier2-logic/ai (generate pipeline), tier2-logic/server/src/compose"
contract: "job tenant.generate"
inputs:
  - "docs/architecture/06_multitenancy_and_ai.md#2"
  - "tier2-logic/ai/src/pipeline"
  - "tier3-data/seed/aa (shape only)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "steps: profile → baseline lines → org & workforce → vendors & contracts → drivers → levers → validate → apply; each typed (zod) with progress written to tenant.status_detail (test with fake model)"
  - "result applied through one applyChangeset (origin ai_generate) and the engine evaluates the new tenant with no errors (pg test)"
  - "on failure the tenant is marked failed with the step and reason; retry endpoint restarts it (test)"
  - "with no OPENROUTER_API_KEY the job uses a recorded fixture draft when GENERATE_FIXTURE=1, otherwise fails fast with a clear status"
gates: [G2, G7]
size: M
notes: "AA seed is a worked example in the prompt; no AA numbers copied into code."
```

## ONB-03 · server: onboarding, industry detect, invites and status routes

```yaml
id: ONB-03
title: "server: onboarding, industry detect, invites and status routes"
epic: ONB
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: high
depends_on: [TEN-02, ONB-04, NXT-02]
tier: 2
package: "tier2-logic/server/src/routes/onboarding"
contract: "POST /api/onboarding, POST /api/onboarding/detect, GET /api/t/:tenant/status, POST/GET /api/t/:tenant/invites, POST /api/invites/accept"
inputs:
  - "tier2-logic/server/src/auth"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "signed-in user can create a tenant; it starts brewing and enqueues tenant.generate (pg test)"
  - "detect returns industry + confidence from the company name (LLM when configured, keyword table in seed otherwise) (test)"
  - "invites: each email gets one mail via the Mailer; accept joins the tenant once (pg test)"
  - "tenant routes other than status return 409 brewing while the tenant is brewing (test)"
gates: [G2, G7]
size: M
notes: ""
```

## ONB-04 · Mailer: pluggable provider (smtp, log, memory) and invite + ready templates

```yaml
id: ONB-04
title: "Mailer: pluggable provider (smtp, log, memory) and invite + ready templates"
epic: ONB
milestone: M6
priority: must
status: todo
stream: A
model: sonnet
effort: medium
depends_on: [API-01]
tier: 2
package: "tier2-logic/server/src/auth/mailer.ts"
contract: "Mailer.send(template)"
inputs:
  - "tier2-logic/server/src/auth/mailer.ts"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "MAIL_PROVIDER=smtp|log|memory; smtp keeps today's behaviour (test)"
  - "invite and tenant-ready templates in plain text with the sign-in link (test)"
  - "memory provider exposes an outbox for tests"
gates: [G1, G2]
size: S
notes: "Default smtp to Mailpit in dev."
```

## ONB-05 · UI: landing hero page

```yaml
id: ONB-05
title: "UI: landing hero page"
epic: ONB
milestone: M6
priority: must
status: todo
stream: C
model: opus
effort: high
depends_on: [NXT-02]
tier: 1
package: "tier1-presentation/web/src/landing"
contract: "route /welcome (public)"
inputs:
  - "docs/ux/01_moodboard.md"
  - "tier1-presentation/ui/src/glass"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "public route with hero (product line, one sentence, Start CTA, Sign in), three feature tiles and an animated glass visual; no airline names, logos or colours (test + lint)"
  - "signed-out users land here; signed-in users with no tenant are offered the wizard (router test)"
  - "fits 1280×720 and 1920×1080 (audit)"
gates: [G1, G2, G12]
size: M
notes: ""
```

## ONB-06 · UI: TurboTax-style onboarding wizard

```yaml
id: ONB-06
title: "UI: TurboTax-style onboarding wizard"
epic: ONB
milestone: M6
priority: must
status: todo
stream: C
model: opus
effort: high
depends_on: [ONB-05, ONB-03]
tier: 1
package: "tier1-presentation/web/src/onboarding"
contract: "route /start"
inputs:
  - "tier1-presentation/web/src/modules/wizard (stepper pattern)"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "one question per screen with progress rail: client type, company name, industry (auto-detected, editable), size and footprint questions prefilled from detect, invite list (add any number of emails, validated), review & create (component tests)"
  - "back/next keeps answers; Enter advances; review shows every answer editable"
  - "submit calls POST /api/onboarding and moves to the brewing screen (test)"
gates: [G1, G2, G12]
size: M
notes: ""
```

## ONB-07 · UI: brewing screen and tenant switcher status

```yaml
id: ONB-07
title: "UI: brewing screen and tenant switcher status"
epic: ONB
milestone: M6
priority: must
status: todo
stream: C
model: sonnet
effort: high
depends_on: [ONB-06]
tier: 1
package: "tier1-presentation/web/src/onboarding (brewing), web/src/global/shell"
contract: "GET /api/t/:tenant/status"
inputs:
  - "tier1-presentation/ui/src/compute/ComputeFlow.tsx"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "brewing screen shows animated progress by step (from status_detail), elapsed time, and that an email follows; polls status and opens the Cockpit when ready (test)"
  - "failed state shows the step and Retry (test)"
  - "tenant switcher shows a brewing badge (test)"
gates: [G1, G2, G12]
size: S
notes: ""
```
