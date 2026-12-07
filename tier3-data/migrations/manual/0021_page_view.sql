-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0020 as the owner role.
--
-- Self-hosted usage telemetry for the UAT: which page (app module or screen) each signed-in user looked at, and for
-- how long. No third-party analytics; the rows stay in this database.
--
--   page_view   global (no tenant_id, no row-level security), SELECT only for glidepath_app (the G7 catalog rule for
--               global tables, like 0010's access_domain_rule). One row per view of a page: the user, the browser
--               tab's session id, the company slug when the page is in one (text, not a key: a view outlives it), the
--               route (a module id or screen name, never a URL or a field), when the view started and the seconds the
--               tab was visible on it. Nothing else is stored about the user.
--
-- The app role writes rows only through one SECURITY DEFINER function (tier 2 calls it for the signed-in user only):
--
--   record_page_view(p_user, p_id, p_session, p_tenant, p_route, p_started_at, p_seconds,
--                    p_max_new_per_hour, p_keep) -> boolean
--
-- The browser sends the view's own id with each report (the start, a heartbeat while visible, the last one when the
-- tab is hidden or closed), so a report is an upsert: the first creates the row, later ones only raise `seconds`
-- (never lower it) and move `updated_at`. A report for an id that belongs to another user changes nothing. Loose
-- caps, passed by tier 2 so the numbers are not in SQL: a user may start at most p_max_new_per_hour views per hour
-- (the call then returns false and writes nothing), and a new row first deletes that user's rows older than p_keep.
-- Errors: 22023 a bad argument, 23503 not a user. Tier 2 never lets these reach the page.
--
-- Fixed search_path, no PUBLIC execute, EXECUTE for glidepath_app. No other table is read or written, so no
-- cross-tenant policy is needed.

CREATE TABLE page_view (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id text NOT NULL,
  tenant_slug text,
  route text NOT NULL,
  started_at timestamptz NOT NULL,
  seconds integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT page_view_pkey PRIMARY KEY (id),
  CONSTRAINT page_view_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_user (id) ON DELETE CASCADE,
  CONSTRAINT page_view_session_id_check CHECK (session_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  CONSTRAINT page_view_tenant_slug_check CHECK (tenant_slug IS NULL OR tenant_slug ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]$'),
  CONSTRAINT page_view_route_check CHECK (route ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  CONSTRAINT page_view_seconds_check CHECK (seconds >= 0 AND seconds <= 86400)
);

CREATE INDEX page_view_user_started_idx ON page_view (user_id, started_at);
CREATE INDEX page_view_started_idx ON page_view (started_at);

GRANT SELECT ON TABLE page_view TO glidepath_app;

-- Creates or updates the view p_id of p_user. True when a row was written. Errors: 22023 not a valid session id,
-- slug, route, start time (more than 2 days back or 5 minutes ahead) or seconds (0 to 86400); 23503 not a user.
CREATE FUNCTION record_page_view(
  p_user uuid,
  p_id uuid,
  p_session text,
  p_tenant text,
  p_route text,
  p_started_at timestamptz,
  p_seconds integer,
  p_max_new_per_hour integer,
  p_keep interval
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_user IS NULL OR p_id IS NULL OR p_started_at IS NULL OR p_seconds IS NULL OR p_max_new_per_hour IS NULL
     OR p_keep IS NULL OR p_max_new_per_hour < 0 OR p_keep < interval '1 day' THEN
    RAISE EXCEPTION 'record_page_view: a required argument is missing or out of range' USING ERRCODE = '22023';
  END IF;
  IF p_session IS NULL OR p_session !~ '^[A-Za-z0-9_-]{8,64}$'
     OR (p_tenant IS NOT NULL AND p_tenant !~ '^[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]$')
     OR p_route IS NULL OR p_route !~ '^[a-z0-9][a-z0-9-]{0,39}$'
     OR p_seconds < 0 OR p_seconds > 86400 THEN
    RAISE EXCEPTION 'record_page_view: not a valid page view' USING ERRCODE = '22023';
  END IF;

  -- a later report of a known view only raises its seconds; another user's id is not touched
  UPDATE page_view v SET seconds = greatest(v.seconds, p_seconds), updated_at = now()
   WHERE v.id = p_id AND v.user_id = p_user;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM page_view v WHERE v.id = p_id) THEN
    RETURN false;
  END IF;

  -- the start time is only checked for a new row, so a long-open view keeps reporting (tier 2 clamps it into range)
  IF p_started_at < now() - interval '2 days' OR p_started_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'record_page_view: the start time is more than 2 days back or 5 minutes ahead' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer INTO v_n FROM page_view v WHERE v.user_id = p_user AND v.created_at > now() - interval '1 hour';
  IF v_n >= p_max_new_per_hour THEN
    RETURN false;
  END IF;

  DELETE FROM page_view v WHERE v.user_id = p_user AND v.started_at < now() - p_keep;
  INSERT INTO page_view (id, user_id, session_id, tenant_slug, route, started_at, seconds)
  VALUES (p_id, p_user, p_session, p_tenant, p_route, p_started_at, p_seconds)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n > 0;
END
$$;

REVOKE ALL ON FUNCTION record_page_view(uuid, uuid, text, text, text, timestamptz, integer, integer, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_page_view(uuid, uuid, text, text, text, timestamptz, integer, integer, interval) TO glidepath_app;
