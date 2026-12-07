-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0019 as the owner role.
--
-- Each login may create a limited number of companies (ONBOARDING_MAX_TENANTS_PER_USER, tier 2 decides the cap).
-- Tier 2 needs the number of tenants a user created, across tenants: tenant is FORCE ROW LEVEL SECURITY and a user
-- sees only the tenants they belong to (and a creator may have left one), so the app role cannot count them.
--
--   count_tenants_created_by(p_user) -> integer   tenants with created_by = p_user, whatever their lifecycle
--                                                 (brewing, ready and failed all count: each one burned a brew)
--
-- The function also takes a transaction-scoped advisory lock per user, so two parallel creations by one user are
-- serialised: the caller counts and calls create_tenant in one transaction and the second waits for the first.
-- Tenants without created_by (the seeded ones) belong to nobody and count for nobody.
--
-- Row-level security, as in 0008 and 0011: the function is owned by the owner role. The one cross-tenant read goes
-- through an owner-only SELECT policy on tenant that is on while glidepath.definer = 'count_tenants_created_by'; the
-- function turns it on for that query and puts the caller's value back. Fixed search_path, no PUBLIC execute,
-- EXECUTE for glidepath_app.

CREATE POLICY tenant_count_created_by_read ON tenant FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'count_tenants_created_by');

CREATE FUNCTION count_tenants_created_by(p_user uuid)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_definer text := current_setting('glidepath.definer', true);
  v_n integer;
BEGIN
  IF p_user IS NULL THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tenant_creation_quota:' || p_user::text, 0));
  PERFORM set_config('glidepath.definer', 'count_tenants_created_by', true);
  SELECT count(*)::integer INTO v_n FROM tenant t WHERE t.created_by = p_user;
  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
  RETURN v_n;
END
$$;

REVOKE ALL ON FUNCTION count_tenants_created_by(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION count_tenants_created_by(uuid) TO glidepath_app;
