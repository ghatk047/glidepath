-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0018 as the owner role.
--
-- STU-01: the Studies home asks, for each study, "what is the latest run on this scenario?". Every study is a solver
-- problem, so the answer is the newest solver_run of a scenario with `spec->>'problem'` = the study's problem. No new
-- table: this index serves that lookup (tenant, scenario, problem, newest first). RLS and grants of solver_run apply.
-- It is an expression index, so the catalog diff of tools/gen-schema leaves it out (SQL-only, like CHECKs).

CREATE INDEX solver_run_problem_idx ON solver_run (tenant_id, scenario_id, (spec->>'problem'), created_at DESC);
