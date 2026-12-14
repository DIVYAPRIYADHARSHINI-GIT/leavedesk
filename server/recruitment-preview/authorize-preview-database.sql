-- Run manually ONLY in the SQL Editor of the explicitly approved, fresh preview Supabase project.
-- Replace NEW_PREVIEW_PROJECT_REF with that project's reference (not a password or connection URL).
-- Do not run this on the live LeaveDesk database. This script is not executed by either app build.
BEGIN;
DO $preview$
DECLARE
  approved_project constant text := 'NEW_PREVIEW_PROJECT_REF';
BEGIN
  IF approved_project !~ '^[a-z0-9]{20}$' THEN
    RAISE EXCEPTION 'Set the reference of the fresh preview project first.';
  END IF;
  IF to_regnamespace('recruitment_local') IS NOT NULL OR EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'f', 'v', 'm') AND (
      n.nspname = 'public' OR c.relname IN ('leavedesk_state', 'leavedesk_email_codes', 'leavedesk_email_sessions', 'leavedesk_rate_limits')
    )
  ) THEN
    RAISE EXCEPTION 'This is not a fresh preview database; leave it unchanged.';
  END IF;
  CREATE SCHEMA leavedesk_preview_access;
  REVOKE ALL ON SCHEMA leavedesk_preview_access FROM PUBLIC;
  CREATE TABLE leavedesk_preview_access.approval (
    scope text PRIMARY KEY CHECK (scope = 'fictional-recruitment-v1'),
    project_ref text NOT NULL CHECK (project_ref ~ '^[a-z0-9]{20}$')
  );
  ALTER TABLE leavedesk_preview_access.approval ENABLE ROW LEVEL SECURITY;
  INSERT INTO leavedesk_preview_access.approval (scope, project_ref) VALUES ('fictional-recruitment-v1', approved_project);
END;
$preview$;
COMMIT;
