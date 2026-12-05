-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0010 as the owner role.
--
-- Passwordless self-registration (NXT-05): who signed in, under which name, and when they were last seen.
--
--   app_user.registered_at   when the user first gave their name on the register page; null: never registered.
--   app_user.last_seen_at    the last sign-in or `GET /api/me` (tier 2 touches it at most once per interval).
--   app_user.created_at      when the row was created. Null for users that predate this migration (their creation
--                            time is unknown); new rows get now() from the default set after the column is added.
--
-- app_user stays a global table, SELECT-only for glidepath_app (the G7 catalog rule for global tables). The app role
-- writes it only through two SECURITY DEFINER functions, and lists the people for the platform administrators
-- through a third:
--
--   register_user(p_user, p_name) -> boolean       sets the name; the first call also sets registered_at (true)
--   touch_user(p_user, p_min_interval) -> boolean   sets last_seen_at = now() when null or older than the interval
--   list_users_for_admin() -> table                 every user with the number of their memberships
--
-- The name is one line, trimmed, 1-120 characters (the contract's ProfileRequest says the same; tier 2 answers 422
-- before this backstop's 22023). Tier 2 lets only PLATFORM_ADMIN_EMAILS call list_users_for_admin.
--
-- Row-level security, as in 0008 and 0010: the functions are owned by the owner role (NOBYPASSRLS; tenant_membership
-- is FORCE ROW LEVEL SECURITY). The one cross-tenant read (counting memberships) goes through an owner-only SELECT
-- policy on tenant_membership that is on while glidepath.definer = 'list_users_for_admin'; the function turns it on
-- for that query and puts the caller's value back. Fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app.

ALTER TABLE app_user
  ADD COLUMN registered_at timestamptz,
  ADD COLUMN last_seen_at timestamptz,
  ADD COLUMN created_at timestamptz;

-- after the ADD: rows that predate this migration keep created_at null (unknown), new rows get now()
ALTER TABLE app_user ALTER COLUMN created_at SET DEFAULT now();

-- Owner only, and only while list_users_for_admin counts the memberships of every user.
CREATE POLICY tenant_membership_admin_list_read ON tenant_membership FOR SELECT TO CURRENT_USER
  USING (current_setting('glidepath.definer', true) = 'list_users_for_admin');

-- ------------------------------------------------------------------------------------------------ register_user

-- Sets the user's name (trimmed). The first call also sets registered_at and returns true; later calls only change
-- the name and return false. Errors: 22023 not a one-line name of 1-120 characters, 23503 not a user.
CREATE FUNCTION register_user(p_user uuid, p_name text)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_name text := btrim(p_name);
  v_first boolean;
BEGIN
  IF v_name IS NULL OR length(v_name) < 1 OR length(v_name) > 120 OR v_name ~ '[\r\n]' THEN
    RAISE EXCEPTION 'register_user: the name must be one line of 1 to 120 characters' USING ERRCODE = '22023';
  END IF;
  SELECT u.registered_at IS NULL INTO v_first FROM app_user u WHERE u.id = p_user FOR UPDATE;
  IF v_first IS NULL THEN
    RAISE EXCEPTION 'register_user: not a user' USING ERRCODE = '23503';
  END IF;
  UPDATE app_user u SET name = v_name, registered_at = coalesce(u.registered_at, now()) WHERE u.id = p_user;
  RETURN v_first;
END
$$;

REVOKE ALL ON FUNCTION register_user(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_user(uuid, text) TO glidepath_app;

-- --------------------------------------------------------------------------------------------------- touch_user

-- Sets last_seen_at = now() when it is null or older than p_min_interval, so a call within the interval writes
-- nothing. True when it wrote. An unknown user or a null id is a no-op (false). Errors: 22023 a negative or null
-- interval.
CREATE FUNCTION touch_user(p_user uuid, p_min_interval interval)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_min_interval IS NULL OR p_min_interval < interval '0' THEN
    RAISE EXCEPTION 'touch_user: the interval must be zero or more' USING ERRCODE = '22023';
  END IF;
  UPDATE app_user u SET last_seen_at = now()
   WHERE u.id = p_user AND (u.last_seen_at IS NULL OR u.last_seen_at <= now() - p_min_interval);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$;

REVOKE ALL ON FUNCTION touch_user(uuid, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION touch_user(uuid, interval) TO glidepath_app;

-- ------------------------------------------------------------------------------------------ list_users_for_admin

-- Every user: address, name, registered_at, last_seen_at, created_at and the number of tenants they are a member
-- of, most recently seen first (never seen last), then by address. The caller's glidepath.definer is put back.
CREATE FUNCTION list_users_for_admin()
  RETURNS TABLE (
    email text,
    name text,
    registered_at timestamptz,
    last_seen_at timestamptz,
    created_at timestamptz,
    memberships integer
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prev_definer text := current_setting('glidepath.definer', true);
BEGIN
  -- the one cross-tenant read: tenant_membership_admin_list_read is on for this query only
  PERFORM set_config('glidepath.definer', 'list_users_for_admin', true);
  RETURN QUERY
    SELECT u.email::text, u.name, u.registered_at, u.last_seen_at, u.created_at,
           coalesce(m.n, 0)::integer
      FROM app_user u
      LEFT JOIN (SELECT tm.user_id, count(*) AS n FROM tenant_membership tm GROUP BY tm.user_id) m ON m.user_id = u.id
     ORDER BY u.last_seen_at DESC NULLS LAST, u.email::text COLLATE "C";
  PERFORM set_config('glidepath.definer', coalesce(v_prev_definer, ''), true);
END
$$;

REVOKE ALL ON FUNCTION list_users_for_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_users_for_admin() TO glidepath_app;
