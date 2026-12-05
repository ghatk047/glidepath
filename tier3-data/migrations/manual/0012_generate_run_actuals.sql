-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0011 as the owner role.
--
-- The cost and time estimate the onboarding wizard shows before Create (NXT-06): once real brews exist, it uses
-- what recent ones took instead of the registry's defaults.
--
--   tenant.lifecycle_detail.run   written by the tenant.generate job when a brew becomes ready: provider, source
--                                 (`provider` or `fixture`), model, calls, tokens, usd (API-equivalent), durationMs,
--                                 finishedAt. No new column: lifecycle_detail is the job's own record (0008).
--
--   generate_run_actuals(p_provider, p_limit) -> one row
--                                 over the p_limit most recent ready tenants brewed by p_provider for real (not from a
--                                 recorded fixture): the number of runs and the 25th, 50th and 75th percentile of
--                                 tokens, usd and duration. Aggregates only: no tenant id, name or answer leaves it.
--
-- Row-level security, as in 0008 and 0011: the function is owned by the owner role (NOBYPASSRLS; tenant is FORCE ROW
-- LEVEL SECURITY). Its one cross-tenant read goes through an owner-only SELECT policy on tenant that is on while
-- glidepath.definer = 'generate_run_actuals'; the function turns it on for that query and puts the caller's value
-- back. Fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app.

-- Owner only, and only while generate_run_actuals reads the recent brews of every tenant.
CREATE POLICY tenant_generate_actuals_read ON tenant FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'generate_run_actuals');

CREATE FUNCTION generate_run_actuals(p_provider text, p_limit integer)
  RETURNS TABLE (
    runs integer,
    tokens_p25 double precision,
    tokens_p50 double precision,
    tokens_p75 double precision,
    usd_p25 double precision,
    usd_p50 double precision,
    usd_p75 double precision,
    duration_ms_p25 double precision,
    duration_ms_p50 double precision,
    duration_ms_p75 double precision
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_definer text := current_setting('glidepath.definer', true);
BEGIN
  IF p_provider IS NULL OR p_provider !~ '^[a-z][a-z-]{0,31}$' THEN
    RAISE EXCEPTION 'generate_run_actuals: not a provider' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'generate_run_actuals: the limit must be 1-100' USING ERRCODE = '22023';
  END IF;

  -- the one cross-tenant read: tenant_generate_actuals_read is on for this query only
  PERFORM set_config('glidepath.definer', 'generate_run_actuals', true);
  RETURN QUERY
    WITH recent AS (
      SELECT (r->>'tokens')::double precision AS tokens,
             (r->>'usd')::double precision AS usd,
             (r->>'durationMs')::double precision AS duration_ms
        FROM (SELECT t.lifecycle_detail->'run' AS r FROM tenant t WHERE t.lifecycle = 'ready') x
       WHERE jsonb_typeof(r) = 'object'
         AND r->>'source' = 'provider'
         AND r->>'provider' = p_provider
         AND jsonb_typeof(r->'tokens') = 'number'
         AND jsonb_typeof(r->'usd') = 'number'
         AND jsonb_typeof(r->'durationMs') = 'number'
       ORDER BY r->>'finishedAt' DESC NULLS LAST
       LIMIT p_limit
    )
    SELECT count(*)::integer,
           percentile_cont(0.25) WITHIN GROUP (ORDER BY tokens),
           percentile_cont(0.5) WITHIN GROUP (ORDER BY tokens),
           percentile_cont(0.75) WITHIN GROUP (ORDER BY tokens),
           percentile_cont(0.25) WITHIN GROUP (ORDER BY usd),
           percentile_cont(0.5) WITHIN GROUP (ORDER BY usd),
           percentile_cont(0.75) WITHIN GROUP (ORDER BY usd),
           percentile_cont(0.25) WITHIN GROUP (ORDER BY duration_ms),
           percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms),
           percentile_cont(0.75) WITHIN GROUP (ORDER BY duration_ms)
      FROM recent;
  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
END
$$;

REVOKE ALL ON FUNCTION generate_run_actuals(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION generate_run_actuals(text, integer) TO glidepath_app;
