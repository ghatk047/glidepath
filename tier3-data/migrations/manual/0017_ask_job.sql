-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0016 as the owner role.
--
-- ASK-01: ask_job, one row per "Ask the model" question. A person types a question in plain English; the worker job
-- `ai.ask` reads the tenant's catalog (ids, labels, bounds; never values), asks the model for tool calls, and tier 2
-- validates them, previews them on the engine and composes the answer from the engine's numbers. Nothing is written to
-- the model until the person confirms (status `applied`, `changeset_id` of the one changeset).
--
--   scenario_id, scenario_version  the scenario the question was asked on and its version then (the apply is based on it).
--   created_by                     the asker. An ask is private to its author: the repository filters on it.
--   question                       1..500 characters, the person's own words (data for the model, never instructions).
--   status                         queued | running | ready | failed | applied | discarded (CHECK).
--   intent                         what_if | explain | solve | unsupported once the reply is read; NULL before.
--   result                         jsonb object: stage, the calls with their validation, preview, answer parts, trace
--                                  cells, the model's summary when it passed the prose guard, solver. Numbers in it come
--                                  from the engine, never from the model.
--   error                          jsonb object { title, detail } of a failed job; NULL otherwise.
--   usage                          jsonb object: provider, model, tokens, source (provider | fixture), durationMs.
--   changeset_id                   the changeset the confirm wrote (origin api, note ask:<id> <question>).
--
-- A tenant table: tenant_id, ENABLE + FORCE RLS, the tenant_isolation policy of 0002_rls.sql, the grants of the other
-- tenant tables. Same-tenant guards as 0004's composite foreign keys (scenario, changeset); created_by -> app_user.

CREATE TABLE ask_job (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL,
  scenario_version integer NOT NULL,
  created_by uuid NOT NULL,
  question text NOT NULL,
  status text NOT NULL,
  intent text,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  error jsonb,
  usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  changeset_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ask_job_pkey PRIMARY KEY (id),
  CONSTRAINT ask_job_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenant (id),
  CONSTRAINT ask_job_scenario_id_fkey FOREIGN KEY (tenant_id, scenario_id) REFERENCES scenario (tenant_id, id),
  CONSTRAINT ask_job_changeset_id_fkey FOREIGN KEY (tenant_id, changeset_id) REFERENCES changeset (tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ask_job_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_user (id),
  CONSTRAINT ask_job_question_check CHECK (length(question) BETWEEN 1 AND 500),
  CONSTRAINT ask_job_status_check CHECK (status IN ('queued', 'running', 'ready', 'failed', 'applied', 'discarded')),
  CONSTRAINT ask_job_intent_check CHECK (intent IS NULL OR intent IN ('what_if', 'explain', 'solve', 'unsupported')),
  CONSTRAINT ask_job_result_check CHECK (jsonb_typeof(result) = 'object'),
  CONSTRAINT ask_job_error_check CHECK (error IS NULL OR jsonb_typeof(error) = 'object'),
  CONSTRAINT ask_job_usage_check CHECK (jsonb_typeof(usage) = 'object')
);
CREATE INDEX ask_job_tenant_id_created_by_created_at_idx ON ask_job (tenant_id, created_by, created_at);

ALTER TABLE ask_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE ask_job FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ask_job FOR ALL TO PUBLIC
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ask_job TO glidepath_app;
