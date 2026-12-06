-- MANUAL migration (ADR-023, docs/adr/ADR-023-manual-migrations.md). Not generated from schema.json: do not
-- drop it when regenerating. Runs after the generated files and manual 0001-0017 as the owner role.
--
-- INV-01: inventory_import, one row per file a person drops on "Add data" (sites, assets, licences, usage, price quotes).
-- The worker job `inventory.import` reads the file from the `imports` bucket, recognises what it is, maps its columns
-- and aggregates it to counts (no person-level row is ever kept). Nothing reaches the tenant's data until the person
-- saves (status `applied`, `changeset_id` of the one changeset). The raw file is deleted on save or discard.
--
--   kind          site | asset | licence | usage | offer; NULL until detected.
--   file_name     the name the person gave, 1..200 characters.
--   object_key    where the raw file sits in the object store (prefix inventory/); NULL once deleted.
--   status        queued | reading | ready | failed | applied | discarded (CHECK).
--   mapping       jsonb object: field -> source column (the person's override over the automatic match).
--   preview       jsonb object: rows, kept, members, rejected (first 20), totals, replaces, missing, matched.
--   error         jsonb object { title, detail } of a failed job; NULL otherwise.
--   changeset_id  the changeset the save wrote (origin api, tenant data: scenario NULL).
--
-- A tenant table: tenant_id, ENABLE + FORCE RLS, the tenant_isolation policy of 0002_rls.sql, the grants of the other
-- tenant tables. Same-tenant guard on changeset as in 0004; created_by -> app_user. Imports are tenant-wide data: any
-- editor of the tenant may read them (unlike an ask, which is private to its author).

CREATE TABLE inventory_import (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL,
  kind text,
  file_name text NOT NULL,
  object_key text,
  status text NOT NULL,
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  preview jsonb NOT NULL DEFAULT '{}'::jsonb,
  error jsonb,
  changeset_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inventory_import_pkey PRIMARY KEY (id),
  CONSTRAINT inventory_import_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenant (id),
  CONSTRAINT inventory_import_changeset_id_fkey FOREIGN KEY (tenant_id, changeset_id) REFERENCES changeset (tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_import_created_by_fkey FOREIGN KEY (created_by) REFERENCES app_user (id),
  CONSTRAINT inventory_import_kind_check CHECK (kind IS NULL OR kind IN ('site', 'asset', 'licence', 'usage', 'offer')),
  CONSTRAINT inventory_import_file_name_check CHECK (length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT inventory_import_status_check CHECK (status IN ('queued', 'reading', 'ready', 'failed', 'applied', 'discarded')),
  CONSTRAINT inventory_import_mapping_check CHECK (jsonb_typeof(mapping) = 'object'),
  CONSTRAINT inventory_import_preview_check CHECK (jsonb_typeof(preview) = 'object'),
  CONSTRAINT inventory_import_error_check CHECK (error IS NULL OR jsonb_typeof(error) = 'object')
);
CREATE INDEX inventory_import_tenant_id_created_at_idx ON inventory_import (tenant_id, created_at);

ALTER TABLE inventory_import ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_import FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory_import FOR ALL TO PUBLIC
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE inventory_import TO glidepath_app;
