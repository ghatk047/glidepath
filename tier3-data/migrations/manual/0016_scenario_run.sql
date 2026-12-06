-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0015 as the owner role.
--
-- MUS-03: scenario_run, the decision journal. One row per preserved run of a scenario: who, when, why (kind, note),
-- what the result was (headline), what changed since the scenario's previous run (changed_summary) and the inputs as
-- they were (inputs), so a run can be compared with another and restored as a new draft.
--
--   scenario_version  the scenario's version the run describes; input_hash the engine's cache key of its resolved
--                     inputs (calc_run.input_hash), so a run points at its calc_run.
--   kind              save | solver | excel_import | publish | restore | auto (CHECK, like scenario.visibility in 0015).
--   headline          jsonb object: the headline output cells of that version, by cell key ({ "res.net[]": n, ... }).
--   changed_summary   jsonb object: { count, people, top: [{ id, member, from, to, by }] } since the previous run.
--   inputs            jsonb object: the scenario's resolved input cells as { "<var>|<member>": n } at that version
--                     (inputs are also reconstructable from changesets; the snapshot keeps compare and restore cheap
--                     and independent of later reverts).
--   node_overrides    jsonb object: the scenario's own node pins at that version as { "<node>|<member>": { value, reason } }
--                     (node_override rows are not inputs, so a restore needs them kept apart from `inputs`).
--
-- A tenant table: tenant_id, ENABLE + FORCE RLS, the tenant_isolation policy of 0002_rls.sql, the grants of the other
-- tenant tables (the code only inserts and reads: a journal is not edited). Same-tenant scenario guard as 0004's
-- composite foreign keys.

CREATE TABLE scenario_run (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL,
  scenario_version integer NOT NULL,
  input_hash text NOT NULL,
  kind text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  note text,
  headline jsonb NOT NULL DEFAULT '{}'::jsonb,
  changed_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  inputs jsonb NOT NULL DEFAULT '{}'::jsonb,
  node_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT scenario_run_pkey PRIMARY KEY (id),
  CONSTRAINT scenario_run_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenant (id),
  CONSTRAINT scenario_run_scenario_id_fkey FOREIGN KEY (tenant_id, scenario_id) REFERENCES scenario (tenant_id, id),
  CONSTRAINT scenario_run_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_user (id),
  CONSTRAINT scenario_run_kind_check CHECK (kind IN ('save', 'solver', 'excel_import', 'publish', 'restore', 'auto')),
  CONSTRAINT scenario_run_note_check CHECK (note IS NULL OR length(note) <= 500),
  CONSTRAINT scenario_run_headline_check CHECK (jsonb_typeof(headline) = 'object'),
  CONSTRAINT scenario_run_changed_summary_check CHECK (jsonb_typeof(changed_summary) = 'object'),
  CONSTRAINT scenario_run_inputs_check CHECK (jsonb_typeof(inputs) = 'object'),
  CONSTRAINT scenario_run_node_overrides_check CHECK (jsonb_typeof(node_overrides) = 'object')
);
CREATE INDEX scenario_run_tenant_id_created_at_idx ON scenario_run (tenant_id, created_at);
CREATE INDEX scenario_run_tenant_id_scenario_id_created_at_idx ON scenario_run (tenant_id, scenario_id, created_at);

ALTER TABLE scenario_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE scenario_run FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON scenario_run FOR ALL TO PUBLIC
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE scenario_run TO glidepath_app;
