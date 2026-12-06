-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0013 as the owner role.
--
-- UAT-03 (scope audit, docs/architecture/12_scope_global_vs_tenant.md): the model definitions are global per
-- model_version and every tenant pins one (tenant.model_version_id, scenario.model_version_id). Two gaps closed here:
--
--   create_tenant              a new tenant pins the latest `published` model version (it used to copy the pin of
--                              the earliest ready tenant, so a new version never reached new tenants). Currency,
--                              years and fiscal calendar are still copied from that tenant. With one published
--                              version (today) the result is the same as before.
--   upgrade_tenants_model_version(semver)
--                              the explicit "move every tenant to model version X" step: re-pins each tenant and its
--                              scenarios to a published version. Owner only (no grant to glidepath_app): the worker's
--                              migrate entry calls it when UPGRADE_TENANTS=1, right after it loads a new spec version.
--                              Tenant values are untouched. A new registry input that a tenant has no value for
--                              stays missing (the engine fails a node only when it reads a missing input): the
--                              seed fills AA's missing defaults on the same run; generated tenants need values
--                              written for new inputs (an open decision, docs/architecture/12_scope_global_vs_tenant.md).
--
-- Row-level security: the owner is NOBYPASSRLS and tenant / scenario are FORCE ROW LEVEL SECURITY. The upgrade reads
-- the tenant list through an owner-only SELECT policy that is on while glidepath.definer names the function (the
-- pattern of 0008), and writes each tenant's rows with app.tenant_id set to it. The caller's settings come back.

-- ------------------------------------------------------------------------------------------------ create_tenant

CREATE OR REPLACE FUNCTION create_tenant(p_slug text, p_name text, p_client_type text, p_industry text, p_custodian uuid)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_tenant text := current_setting('app.tenant_id', true);
  v_prev_definer text := current_setting('glidepath.definer', true);
  v_name text := btrim(p_name);
  v_industry text := nullif(btrim(p_industry), '');
  v_template tenant%ROWTYPE;
  v_model uuid;
  v_id uuid := gen_random_uuid();
  v_constraint text;
BEGIN
  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$' THEN
    RAISE EXCEPTION 'create_tenant: the slug must be 2-32 of a-z, 0-9 and -, not starting or ending with -'
      USING ERRCODE = '22023';
  END IF;
  IF v_name IS NULL OR v_name = '' OR length(v_name) > 200 OR v_name ~ '[\r\n]' THEN
    RAISE EXCEPTION 'create_tenant: the name must be one line of 1-200 characters' USING ERRCODE = '22023';
  END IF;
  IF p_client_type IS NOT NULL AND p_client_type !~ '^[a-z][a-z_]{0,31}$' THEN
    RAISE EXCEPTION 'create_tenant: not a client type' USING ERRCODE = '22023';
  END IF;
  IF v_industry IS NOT NULL AND (length(v_industry) > 200 OR v_industry ~ '[\r\n]') THEN
    RAISE EXCEPTION 'create_tenant: the industry must be one line of at most 200 characters' USING ERRCODE = '22023';
  END IF;
  IF p_custodian IS NULL OR NOT EXISTS (SELECT 1 FROM app_user u WHERE u.id = p_custodian) THEN
    RAISE EXCEPTION 'create_tenant: the custodian is not a user' USING ERRCODE = '23503';
  END IF;

  -- the one cross-tenant read: tenant_definer_read (0008) is on for this statement only
  PERFORM set_config('glidepath.definer', 'create_tenant', true);
  SELECT t.* INTO v_template FROM tenant t WHERE t.lifecycle = 'ready' ORDER BY t.created_at, t.id LIMIT 1;
  PERFORM set_config('glidepath.definer', '', true);
  IF v_template.id IS NULL THEN
    RAISE EXCEPTION 'create_tenant: no ready tenant to copy currency, years, fiscal calendar and model version from'
      USING ERRCODE = '55000';
  END IF;
  -- the current product model: the latest published version (model_version is global); the template's pin when
  -- none is published
  SELECT mv.id INTO v_model FROM model_version mv WHERE mv.status = 'published' ORDER BY mv.created_at DESC, mv.semver DESC LIMIT 1;
  v_model := coalesce(v_model, v_template.model_version_id);

  -- the writes, as the new tenant (tenant_isolation)
  PERFORM set_config('app.tenant_id', v_id::text, true);
  BEGIN
    INSERT INTO tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id,
                        status, created_at, lifecycle, lifecycle_detail, client_type, industry, created_by)
      VALUES (v_id, p_slug, v_name, v_template.currency, v_template.base_year, v_template.target_year,
              v_template.fiscal_calendar, NULL, v_model, 'setup', now(), 'brewing', '{}'::jsonb,
              p_client_type, v_industry, p_custodian);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'tenant_slug_key' THEN
      RAISE EXCEPTION 'create_tenant: the slug "%" is taken', p_slug USING ERRCODE = '23505';
    END IF;
    RAISE;
  END;
  INSERT INTO tenant_membership (tenant_id, user_id, role) VALUES (v_id, p_custodian, 'owner');

  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
  PERFORM set_config('app.tenant_id', coalesce(v_prev_tenant, ''), true);
  RETURN v_id;
END
$$;

-- CREATE OR REPLACE keeps the grants of 0008; restated so this file reads on its own.
REVOKE ALL ON FUNCTION create_tenant(text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_tenant(text, text, text, text, uuid) TO glidepath_app;

-- ------------------------------------------------------------------------------- upgrade_tenants_model_version

-- Owner only, and only while upgrade_tenants_model_version lists the tenants it re-pins.
CREATE POLICY tenant_upgrade_read ON tenant FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'upgrade_tenants_model_version');

-- Re-pins every tenant (any lifecycle) and every one of its scenarios to the published model version p_semver.
-- One row per tenant that changed: its id, slug, the semver it was on and how many scenarios moved. Idempotent: a
-- second run returns no rows. Errors: 22023 no semver, P0002 no such version, 55000 the version is not published.
CREATE FUNCTION upgrade_tenants_model_version(p_semver text)
  RETURNS TABLE (tenant_id uuid, slug text, from_semver text, scenarios integer)
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_prev_tenant text := current_setting('app.tenant_id', true);
  v_prev_definer text := current_setting('glidepath.definer', true);
  v_target model_version%ROWTYPE;
  v_ids uuid[];
  v_id uuid;
  v_slug text;
  v_from uuid;
  v_n integer;
BEGIN
  IF p_semver IS NULL OR btrim(p_semver) = '' THEN
    RAISE EXCEPTION 'upgrade_tenants_model_version: a semver is required' USING ERRCODE = '22023';
  END IF;
  SELECT mv.* INTO v_target FROM model_version mv WHERE mv.semver = btrim(p_semver);
  IF v_target.id IS NULL THEN
    RAISE EXCEPTION 'upgrade_tenants_model_version: no model version %', p_semver USING ERRCODE = 'P0002';
  END IF;
  IF v_target.status <> 'published' THEN
    RAISE EXCEPTION 'upgrade_tenants_model_version: model version % is %, not published', p_semver, v_target.status
      USING ERRCODE = '55000';
  END IF;

  -- the one cross-tenant read: tenant_upgrade_read is on for this statement only
  PERFORM set_config('glidepath.definer', 'upgrade_tenants_model_version', true);
  SELECT array_agg(t.id ORDER BY t.created_at, t.id) INTO v_ids FROM tenant t;
  PERFORM set_config('glidepath.definer', '', true);

  FOREACH v_id IN ARRAY coalesce(v_ids, ARRAY[]::uuid[]) LOOP
    PERFORM set_config('app.tenant_id', v_id::text, true);
    SELECT t.slug, t.model_version_id INTO v_slug, v_from FROM tenant t WHERE t.id = v_id;
    UPDATE scenario s SET model_version_id = v_target.id WHERE s.tenant_id = v_id AND s.model_version_id <> v_target.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_from <> v_target.id THEN
      UPDATE tenant t SET model_version_id = v_target.id WHERE t.id = v_id;
    END IF;
    IF v_from <> v_target.id OR v_n > 0 THEN
      tenant_id := v_id;
      slug := v_slug;
      from_semver := (SELECT mv.semver FROM model_version mv WHERE mv.id = v_from);
      scenarios := v_n;
      RETURN NEXT;
    END IF;
  END LOOP;

  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
  PERFORM set_config('app.tenant_id', coalesce(v_prev_tenant, ''), true);
END
$$;

REVOKE ALL ON FUNCTION upgrade_tenants_model_version(text) FROM PUBLIC;
