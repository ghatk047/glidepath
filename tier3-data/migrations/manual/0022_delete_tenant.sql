-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0021 as the owner role.
--
-- TEN-05: a member may delete a company. The app role has no DELETE on tenant or audit_log, so one SECURITY DEFINER
-- function removes every row of one tenant, in foreign-key order, in the caller's transaction.
--
--   delete_tenant(p_tenant, p_user) -> void
--
-- The caller's transaction must already be scoped to that tenant (app.tenant_id), so a connection scoped to one
-- company can never remove another. It refuses a caller who is not a member (P0002, the same answer as an unknown tenant) and the protected company
-- `aa` (42501): the seeded American Airlines tenant is the demo and the template create_tenant copies settings from.
-- It also removes the e-mail domain rules naming the slug, so a company created later with the same slug does not
-- inherit them. A new tenant table must be added here (the tenant row's foreign keys make a forgotten one fail).
--
-- Row-level security, as in 0008: the function is owned by the owner role (NOBYPASSRLS; tenant tables are FORCE ROW
-- LEVEL SECURITY), so it sees only the rows of the tenant the transaction is scoped to.
-- Fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app only.

CREATE FUNCTION delete_tenant(p_tenant uuid, p_user uuid)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_tenant text := current_setting('app.tenant_id', true);
  v_slug text;
BEGIN
  IF p_tenant IS NULL OR p_user IS NULL OR v_prev_tenant IS DISTINCT FROM p_tenant::text THEN
    RAISE EXCEPTION 'delete_tenant: no such tenant' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenant_membership m WHERE m.tenant_id = p_tenant AND m.user_id = p_user) THEN
    RAISE EXCEPTION 'delete_tenant: no such tenant' USING ERRCODE = 'P0002';
  END IF;
  SELECT t.slug INTO v_slug FROM tenant t WHERE t.id = p_tenant FOR UPDATE;
  IF v_slug IS NULL THEN
    RAISE EXCEPTION 'delete_tenant: no such tenant' USING ERRCODE = 'P0002';
  END IF;
  IF lower(v_slug) = 'aa' THEN
    RAISE EXCEPTION 'delete_tenant: this company is protected' USING ERRCODE = '42501';
  END IF;

  DELETE FROM line_item_lever WHERE tenant_id = p_tenant;
  DELETE FROM line_item WHERE tenant_id = p_tenant;
  DELETE FROM source WHERE tenant_id = p_tenant;
  DELETE FROM variable_value WHERE tenant_id = p_tenant;
  DELETE FROM scenario_value WHERE tenant_id = p_tenant;
  DELETE FROM node_override WHERE tenant_id = p_tenant;
  DELETE FROM calc_run WHERE tenant_id = p_tenant;
  DELETE FROM solver_run WHERE tenant_id = p_tenant;
  DELETE FROM ask_job WHERE tenant_id = p_tenant;
  DELETE FROM scenario_run WHERE tenant_id = p_tenant;
  DELETE FROM inventory_import WHERE tenant_id = p_tenant;
  DELETE FROM import_job WHERE tenant_id = p_tenant;
  DELETE FROM export_job WHERE tenant_id = p_tenant;
  DELETE FROM market_snapshot WHERE tenant_id = p_tenant;
  DELETE FROM ai_reconfig_job WHERE tenant_id = p_tenant;
  DELETE FROM change WHERE tenant_id = p_tenant;
  DELETE FROM changeset WHERE tenant_id = p_tenant;
  DELETE FROM scenario WHERE tenant_id = p_tenant;
  DELETE FROM dimension_member WHERE tenant_id = p_tenant;
  DELETE FROM audit_log WHERE tenant_id = p_tenant;
  DELETE FROM stored_object WHERE tenant_id = p_tenant;
  DELETE FROM tenant_invite WHERE tenant_id = p_tenant;
  DELETE FROM tenant_membership WHERE tenant_id = p_tenant;
  DELETE FROM access_domain_rule WHERE tenant_slug = v_slug;
  DELETE FROM tenant WHERE id = p_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delete_tenant: the tenant row was not removed';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION delete_tenant(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_tenant(uuid, uuid) TO glidepath_app;
