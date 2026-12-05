-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0009 as the owner role. Its function
-- bodies read tenant.lifecycle (0008) when they run, not when they are created.
--
-- Access by e-mail domain (Cloudflare Access sign-in, OPS-09): a platform administrator says which tenants the
-- people of an address domain see, and with which role. `bp.com` -> `bp`, `united.com` -> `united-airlines`,
-- `gmail.com` -> `*` (every ready tenant, including ones created or imported later).
--
--   access_domain_rule   global (no tenant_id, no row-level security), SELECT only for glidepath_app (the G7
--                        catalog rule for global tables, like 0009's market_benchmark). tenant_slug `*` is every
--                        ready tenant. role is never `owner`.
--
-- The app role writes rules only through two SECURITY DEFINER functions (tier 2 lets only PLATFORM_ADMIN_EMAILS
-- call them), and turns rules into memberships through a third:
--
--   access_domain_rule_put(p_domain, p_tenant_slug, p_role, p_actor)  add a rule, or change its role
--   access_domain_rule_delete(p_domain, p_tenant_slug) -> boolean     remove a rule (false: there was none)
--   access_domain_sync(p_user) -> integer                              add the memberships the user's domain grants
--
-- access_domain_sync reads the user's address domain, finds the ready tenants its rules name (a slug rule wins over
-- `*` for the role of a tenant both match), and adds a membership for each tenant the user is not a member of yet
-- (ON CONFLICT DO NOTHING: an existing membership and its role are never changed). It returns the number added.
-- Unlike ACCESS_AUTO_TENANTS (TEN-04, tier 2 `joinTenant`), a rule also grants tenants a user created (onboarding,
-- a bundle import): the administrator named the domain, so that is the point of the rule.
--
-- Removing a rule does not remove memberships it already granted: an owner removes members of their tenant.
--
-- Row-level security, as in 0008: the functions are owned by the owner role (NOBYPASSRLS; tenant tables are FORCE
-- ROW LEVEL SECURITY). The one cross-tenant read (which tenants exist and are ready) goes through an owner-only
-- SELECT policy on tenant that is on while glidepath.definer = 'access_domain_sync'; the function turns it on for
-- that lookup and off again. Each membership is written with app.tenant_id set to its tenant (tenant_isolation),
-- and the caller's settings are put back before the function returns. Fixed search_path, no PUBLIC execute,
-- EXECUTE for glidepath_app only.

CREATE TABLE access_domain_rule (
  domain citext NOT NULL,
  tenant_slug text NOT NULL,
  role tenant_membership_role NOT NULL DEFAULT 'editor',
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT access_domain_rule_pkey PRIMARY KEY (domain, tenant_slug),
  CONSTRAINT access_domain_rule_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_user (id),
  -- a lower-case host name with at least one dot (text comparison: a citext `~` would ignore case)
  CONSTRAINT access_domain_rule_domain_check CHECK (
    length(domain::text) <= 253
    AND domain::text ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
  ),
  -- a tenant slug (create_tenant's rule), or `*` for every ready tenant
  CONSTRAINT access_domain_rule_tenant_slug_check CHECK (tenant_slug = '*' OR tenant_slug ~ '^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$'),
  CONSTRAINT access_domain_rule_role_check CHECK (role <> 'owner')
);

GRANT SELECT ON TABLE access_domain_rule TO glidepath_app;

-- Owner only, and only while access_domain_sync looks up the ready tenants a rule names.
CREATE POLICY tenant_access_sync_read ON tenant FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'access_domain_sync');

-- ------------------------------------------------------------------------------------------ access_domain_rule_put

-- Adds the rule, or sets the role of an existing one (its creator and creation time stay). The domain is trimmed and
-- lower-cased. The tenant need not exist yet (a rule may precede an import). Errors: 22023 bad argument, 23503 the
-- actor is not a user.
CREATE FUNCTION access_domain_rule_put(p_domain text, p_tenant_slug text, p_role tenant_membership_role, p_actor uuid)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_domain text := lower(btrim(p_domain));
BEGIN
  IF v_domain IS NULL OR length(v_domain) > 253
     OR v_domain !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' THEN
    RAISE EXCEPTION 'access_domain_rule_put: not a domain name' USING ERRCODE = '22023';
  END IF;
  IF p_tenant_slug IS NULL OR (p_tenant_slug <> '*' AND p_tenant_slug !~ '^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$') THEN
    RAISE EXCEPTION 'access_domain_rule_put: not a tenant slug or *' USING ERRCODE = '22023';
  END IF;
  IF p_role IS NULL OR p_role = 'owner' THEN
    RAISE EXCEPTION 'access_domain_rule_put: the role must be editor, viewer or advisor' USING ERRCODE = '22023';
  END IF;
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM app_user u WHERE u.id = p_actor) THEN
    RAISE EXCEPTION 'access_domain_rule_put: the actor is not a user' USING ERRCODE = '23503';
  END IF;
  INSERT INTO access_domain_rule (domain, tenant_slug, role, created_by)
    VALUES (v_domain, p_tenant_slug, p_role, p_actor)
    -- column-list form: the DATA-01 grep for superuser-only statements would read the plain form as the session command
    ON CONFLICT (domain, tenant_slug) DO UPDATE SET (role) = ROW(EXCLUDED.role);
END
$$;

REVOKE ALL ON FUNCTION access_domain_rule_put(text, text, tenant_membership_role, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION access_domain_rule_put(text, text, tenant_membership_role, uuid) TO glidepath_app;

-- --------------------------------------------------------------------------------------- access_domain_rule_delete

-- Removes the rule; false when there was none. Memberships it granted stay.
CREATE FUNCTION access_domain_rule_delete(p_domain text, p_tenant_slug text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM access_domain_rule r WHERE r.domain = lower(btrim(p_domain)) AND r.tenant_slug = p_tenant_slug;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$;

REVOKE ALL ON FUNCTION access_domain_rule_delete(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION access_domain_rule_delete(text, text) TO glidepath_app;

-- ------------------------------------------------------------------------------------------- access_domain_sync

-- Adds the memberships the rules of p_user's address domain grant, on ready tenants only, and returns how many it
-- added (0 when the domain has no rule). Never changes or removes a membership. Errors: 22023 no user id, 23503 not a
-- user.
CREATE FUNCTION access_domain_sync(p_user uuid)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_tenant text := current_setting('app.tenant_id', true);
  v_prev_definer text := current_setting('glidepath.definer', true);
  v_email citext;
  v_domain text;
  v_ids uuid[];
  v_roles tenant_membership_role[];
  v_added integer := 0;
  v_n integer;
BEGIN
  IF p_user IS NULL THEN
    RAISE EXCEPTION 'access_domain_sync: no user' USING ERRCODE = '22023';
  END IF;
  SELECT u.email INTO v_email FROM app_user u WHERE u.id = p_user;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'access_domain_sync: not a user' USING ERRCODE = '23503';
  END IF;
  v_domain := lower(split_part(v_email::text, '@', 2));
  IF NOT EXISTS (SELECT 1 FROM access_domain_rule r WHERE r.domain = v_domain) THEN
    RETURN 0;
  END IF;

  -- the one cross-tenant read: tenant_access_sync_read is on for this statement only
  PERFORM set_config('glidepath.definer', 'access_domain_sync', true);
  SELECT array_agg(g.id ORDER BY g.id), array_agg(g.role ORDER BY g.id) INTO v_ids, v_roles
    FROM (SELECT DISTINCT ON (t.id) t.id, r.role
            FROM access_domain_rule r
            JOIN tenant t ON r.tenant_slug = '*' OR t.slug = r.tenant_slug
           WHERE r.domain = v_domain AND t.lifecycle = 'ready'
           ORDER BY t.id, (r.tenant_slug = '*')) g;
  PERFORM set_config('glidepath.definer', '', true);

  -- the writes, one tenant at a time (tenant_isolation)
  FOR i IN 1 .. coalesce(array_length(v_ids, 1), 0) LOOP
    PERFORM set_config('app.tenant_id', v_ids[i]::text, true);
    INSERT INTO tenant_membership (tenant_id, user_id, role) VALUES (v_ids[i], p_user, v_roles[i])
      ON CONFLICT (tenant_id, user_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_added := v_added + v_n;
  END LOOP;

  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
  PERFORM set_config('app.tenant_id', coalesce(v_prev_tenant, ''), true);
  RETURN v_added;
END
$$;

REVOKE ALL ON FUNCTION access_domain_sync(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION access_domain_sync(uuid) TO glidepath_app;
