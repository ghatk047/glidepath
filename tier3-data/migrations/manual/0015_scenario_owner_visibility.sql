-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0014 as the owner role.
--
-- MUS-02: personal drafts. scenario.owner_id is the user whose draft (or creation) a scenario is, and
-- scenario.visibility is `draft` (only the owner writes it in place; anyone else's write forks it into their own
-- draft) or `shared` (the whole tenant sees it; a write forks it into the writer's draft). The domain's
-- applyChangeset applies the rule; this file only stores it.
--
-- Backfill: owner_id = created_by. Every existing scenario becomes `shared`, so nothing changes for today's users;
-- presets stay locked (they fork on first edit as before). `visibility` is text with a CHECK rather than an enum type,
-- like tenant.lifecycle (0008): the manual-overlay model only knows the enums of schema.json.
-- scenario is a tenant table already covered by FORCE RLS and grants in 0002_rls.sql; the new columns inherit them.

ALTER TABLE scenario ADD COLUMN owner_id uuid;
ALTER TABLE scenario ADD COLUMN visibility text NOT NULL DEFAULT 'shared';
UPDATE scenario SET owner_id = created_by;
ALTER TABLE scenario ADD CONSTRAINT scenario_visibility_check CHECK (visibility IN ('draft', 'shared'));
