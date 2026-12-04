# POP · Pop-out and full screen on every card

Feature 2. Built once in `GlassPanel`: a maximize control in the header opens the same panel content full screen in a glass overlay (Esc / button to close, focus trapped, charts re-measure). Every module's panels get it by default.

| id | title | ms | model/effort | size | depends on |
|---|---|---|---|---|---|
| POP-01 | ui: GlassPanel expand to full screen | M6 | opus/high | S | UI-02 |
| POP-02 | web: pop-out on every module panel and audit | M6 | sonnet/high | S | POP-01 |

## POP-01 · ui: GlassPanel expand to full screen

```yaml
id: POP-01
title: "ui: GlassPanel expand to full screen"
epic: POP
milestone: M6
priority: must
status: todo
stream: A
model: opus
effort: high
depends_on: [UI-02]
tier: 1
package: "tier1-presentation/ui/src/glass"
contract: "GlassPanel prop expandable (default true when header)"
inputs:
  - "tier1-presentation/ui/src/glass/GlassPanel.tsx"
  - "tier1-presentation/ui/src/overlays"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "header shows a maximize icon button; click opens the panel full screen in a portal overlay with the same children (component test)"
  - "Esc, the close button and backdrop click restore it; focus returns to the button; focus is trapped while open (test)"
  - "ResizeObserver-based charts re-render at the new size (test with a chart)"
  - "reduced motion respected; tokens only"
gates: [G1, G2, G12]
size: S
notes: ""
```

## POP-02 · web: pop-out on every module panel and audit

```yaml
id: POP-02
title: "web: pop-out on every module panel and audit"
epic: POP
milestone: M6
priority: must
status: todo
stream: C
model: sonnet
effort: high
depends_on: [POP-01]
tier: 1
package: "tier1-presentation/web/src/modules"
contract: "all modules"
inputs:
  - "tier1-presentation/web/src/modules"
  - "docs/backlog/NXT.md#Build rules"
acceptance:
  - "every GlassPanel with a header in every module can be expanded (test that walks the module registry)"
  - "panels with internal scroll show all rows when expanded"
  - "desktop audit passes at both sizes"
gates: [G1, G2, G11]
size: S
notes: ""
```
