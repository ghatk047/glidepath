-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0007 as the owner role.
--
-- TEN-01 (onboarding; NXT-02 contract decisions): the lifecycle of a tenant's model data, its client type and
-- industry, invitations, and the two SECURITY DEFINER functions the app role needs for the steps that start
-- outside any tenant (creating one, accepting an invitation to one).
--
--   tenant.lifecycle         brewing | ready | failed (contract TenantLifecycle). Distinct from tenant.status, the
--                            spec enum setup | active | archived. Existing rows read `ready`.
--   tenant.lifecycle_detail  jsonb object: steps, error, jobId, startedAt, updatedAt of the tenant.generate job
--                            (contract TenantStatusResponse); `{}` for tenants that predate onboarding.
--   tenant.client_type, tenant.industry, tenant.created_by (the custodian who created it).
--   tenant_invite            a tenant table (tenant_id, ENABLE + FORCE RLS, the tenant_isolation policy of
--                            0002_rls.sql). Only a sha256 hex hash of the token is stored (CHECK), never the token.
--
-- Row-level security and the definer functions. The functions are owned by the owner role, which is NOBYPASSRLS,
-- and every tenant table is FORCE ROW LEVEL SECURITY: SECURITY DEFINER does not lift RLS here. So each function
--   * sets app.tenant_id to the one tenant it writes (set_config(..., true)) and puts the caller's value back
--     before it returns (a raised error rolls the setting back with the caller's transaction or savepoint);
--   * reads across tenants only through an owner-only SELECT policy (`*_definer_read`, TO the owner role, like
--     0002's global_rows_owner) that is on while glidepath.definer names the function. The function turns it on
--     for its one lookup and off again. The app role never matches these policies (they are not TO it), so
--     setting glidepath.definer itself shows it nothing.
-- Both functions have a fixed search_path, no PUBLIC execute, and EXECUTE for glidepath_app only.

-- ---------------------------------------------------------------------------------------------------- tenant

ALTER TABLE tenant
  ADD COLUMN lifecycle text NOT NULL DEFAULT 'ready',
  ADD COLUMN lifecycle_detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN client_type text,
  ADD COLUMN industry text,
  ADD COLUMN created_by uuid;

ALTER TABLE tenant
  ADD CONSTRAINT tenant_lifecycle_check CHECK (lifecycle IN ('brewing', 'ready', 'failed')),
  ADD CONSTRAINT tenant_lifecycle_detail_check CHECK (jsonb_typeof(lifecycle_detail) = 'object'),
  ADD CONSTRAINT tenant_client_type_check CHECK (client_type ~ '^[a-z][a-z_]{0,31}$'),
  ADD CONSTRAINT tenant_industry_check CHECK (industry = btrim(industry) AND length(industry) BETWEEN 1 AND 200 AND industry !~ '[\r\n]'),
  ADD CONSTRAINT tenant_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_user (id);

-- Owner only, and only while create_tenant looks up the tenant it copies settings from.
CREATE POLICY tenant_definer_read ON tenant FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'create_tenant');

-- ------------------------------------------------------------------------------------------------ tenant_invite

CREATE TABLE tenant_invite (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  email citext NOT NULL,
  role tenant_membership_role NOT NULL,
  token_hash text NOT NULL,
  invited_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid,
  CONSTRAINT tenant_invite_pkey PRIMARY KEY (id),
  CONSTRAINT tenant_invite_token_hash_key UNIQUE (token_hash),
  CONSTRAINT tenant_invite_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenant (id),
  CONSTRAINT tenant_invite_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES app_user (id),
  CONSTRAINT tenant_invite_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES app_user (id),
  -- a sha256 hex digest: the raw token (base64url) can never be stored by mistake
  CONSTRAINT tenant_invite_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT tenant_invite_email_check CHECK (email::text ~ '^[^@[:space:]]+@[^@[:space:]]+$' AND length(email::text) <= 254),
  CONSTRAINT tenant_invite_accepted_check CHECK ((accepted_at IS NULL) = (accepted_by IS NULL))
);
CREATE INDEX tenant_invite_tenant_id_created_at_idx ON tenant_invite (tenant_id, created_at);

ALTER TABLE tenant_invite ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_invite FORCE ROW LEVEL SECURITY;
-- rows of the tenant in app.tenant_id only; none when it is not set
CREATE POLICY tenant_isolation ON tenant_invite FOR ALL TO PUBLIC
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- Owner only, and only while accept_invite looks the token hash up (the accepting user is not a member yet).
CREATE POLICY tenant_invite_definer_read ON tenant_invite FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'accept_invite');
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE tenant_invite TO glidepath_app;

-- ------------------------------------------------------------------------------------------------ create_tenant

-- A new tenant in lifecycle `brewing` (spec status `setup`) with the custodian as its owner, in one statement.
-- Currency, base and target year, fiscal calendar and the pinned model version are copied from the earliest
-- created `ready` tenant (the seeded one), so no business value is written here; the tenant.generate job
-- replaces them with the client's own. Errors: 22023 bad argument, 23503 custodian is not a user, 23505 slug
-- taken, 55000 no ready tenant to copy from.
CREATE FUNCTION create_tenant(p_slug text, p_name text, p_client_type text, p_industry text, p_custodian uuid)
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

  -- the one cross-tenant read: tenant_definer_read is on for this statement only
  PERFORM set_config('glidepath.definer', 'create_tenant', true);
  SELECT t.* INTO v_template FROM tenant t WHERE t.lifecycle = 'ready' ORDER BY t.created_at, t.id LIMIT 1;
  PERFORM set_config('glidepath.definer', '', true);
  IF v_template.id IS NULL THEN
    RAISE EXCEPTION 'create_tenant: no ready tenant to copy currency, years, fiscal calendar and model version from'
      USING ERRCODE = '55000';
  END IF;

  -- the writes, as the new tenant (tenant_isolation)
  PERFORM set_config('app.tenant_id', v_id::text, true);
  BEGIN
    INSERT INTO tenant (id, slug, name, currency, base_year, target_year, fiscal_calendar, ticker, model_version_id,
                        status, created_at, lifecycle, lifecycle_detail, client_type, industry, created_by)
      VALUES (v_id, p_slug, v_name, v_template.currency, v_template.base_year, v_template.target_year,
              v_template.fiscal_calendar, NULL, v_template.model_version_id, 'setup', now(), 'brewing', '{}'::jsonb,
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

REVOKE ALL ON FUNCTION create_tenant(text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_tenant(text, text, text, text, uuid) TO glidepath_app;

-- ------------------------------------------------------------------------------------------------ accept_invite

-- Accepts the invitation whose token hashes to p_token_hash for user p_user: single use (the UPDATE only takes a
-- row not yet accepted and not expired, so of two concurrent accepts one wins), and only for the address it was
-- sent to (app_user.email, case-insensitive). Adds the membership with the invite's role unless the user is a
-- member already (an existing role is never changed); already_member says which. Messages name nothing of the
-- invite or its tenant. Errors: 22023 not a token hash, 23503 not a user, P0002 no such invite, 42501 the invite
-- is for another address, 55000 with DETAIL `used` or `expired`.
CREATE FUNCTION accept_invite(p_token_hash text, p_user uuid)
  RETURNS TABLE (tenant_id uuid, already_member boolean)
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_prev_tenant text := current_setting('app.tenant_id', true);
  v_prev_definer text := current_setting('glidepath.definer', true);
  v_email citext;
  v_invite tenant_invite%ROWTYPE;
  v_n integer;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'accept_invite: not a token hash' USING ERRCODE = '22023';
  END IF;
  SELECT u.email INTO v_email FROM app_user u WHERE u.id = p_user;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'accept_invite: not a user' USING ERRCODE = '23503';
  END IF;

  -- the one cross-tenant read: tenant_invite_definer_read is on for this statement only
  PERFORM set_config('glidepath.definer', 'accept_invite', true);
  SELECT i.* INTO v_invite FROM tenant_invite i WHERE i.token_hash = p_token_hash;
  PERFORM set_config('glidepath.definer', '', true);
  IF v_invite.id IS NULL THEN
    RAISE EXCEPTION 'accept_invite: no such invite' USING ERRCODE = 'P0002';
  END IF;
  IF v_invite.email <> v_email THEN
    RAISE EXCEPTION 'accept_invite: the invite is for another address' USING ERRCODE = '42501';
  END IF;

  -- the writes, as the invite's tenant (tenant_isolation)
  PERFORM set_config('app.tenant_id', v_invite.tenant_id::text, true);
  UPDATE tenant_invite i SET accepted_at = now(), accepted_by = p_user
   WHERE i.id = v_invite.id AND i.accepted_at IS NULL AND i.expires_at > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    IF v_invite.accepted_at IS NULL AND v_invite.expires_at <= now() THEN
      RAISE EXCEPTION 'accept_invite: the invite has expired' USING ERRCODE = '55000', DETAIL = 'expired';
    END IF;
    RAISE EXCEPTION 'accept_invite: the invite was already used' USING ERRCODE = '55000', DETAIL = 'used';
  END IF;
  INSERT INTO tenant_membership (tenant_id, user_id, role) VALUES (v_invite.tenant_id, p_user, v_invite.role)
    ON CONFLICT (tenant_id, user_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
  PERFORM set_config('app.tenant_id', coalesce(v_prev_tenant, ''), true);
  tenant_id := v_invite.tenant_id;
  already_member := v_n = 0;
  RETURN NEXT;
END
$$;

REVOKE ALL ON FUNCTION accept_invite(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accept_invite(text, uuid) TO glidepath_app;
