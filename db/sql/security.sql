-- NUVA CLUB security layer: roles, grants, row-level security, append-only records.
--
-- Idempotent. Applied by `npm run db:migrate` after every schema migration,
-- so new tables are covered automatically:
--   * every table in schema "app" gets RLS + a tenant policy on clinic_id (the club)
--   * every table in schema "org" gets RLS + a policy on organization_id
--   * medflow_app reaches club and organisation data only through those policies
--   * medflow_platform has no grant on any table in schema "app" or "org"
--   * medflow_provisioner can only set up organisations, clubs, staff and starter data
--
-- Runs as the schema owner (migration role). Never used at runtime.

-- ---------------------------------------------------------------------------
-- Roles (tasks.ts gives them LOGIN + passwords; created NOLOGIN here so
-- migrations work on their own)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['medflow_app', 'medflow_platform', 'medflow_provisioner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END $$;

-- Nobody gets anything by default.
REVOKE ALL ON SCHEMA app, org, platform, sys FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.current_clinic_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.clinic_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- The organisation in scope: set explicitly by the Admin panel (withOrg), or
-- the organisation of the club in scope (a club reads its organisation's
-- default rules). SECURITY DEFINER so it works for every role without a
-- grant on platform.clinics; it reveals only the caller's own organisation.
CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$
    SELECT coalesce(
      nullif(current_setting('app.org_id', true), '')::uuid,
      (SELECT c.organization_id FROM platform.clinics c
        WHERE c.id = nullif(current_setting('app.clinic_id', true), '')::uuid)
    )
  $$;

CREATE OR REPLACE FUNCTION sys.reject_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION '% on %.% is not allowed: table is append-only', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;

-- Admin sign-in needs to find an admin by email before the organisation is
-- known. Returns only the ids; the row itself is then read under RLS.
CREATE OR REPLACE FUNCTION org.find_admin_for_login(p_email text)
  RETURNS TABLE (admin_id uuid, organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$
    SELECT a.id, a.organization_id FROM org.admins a WHERE lower(a.email) = lower(p_email) LIMIT 1
  $$;

-- A member page opens from the club's QR token before any club is in scope.
CREATE OR REPLACE FUNCTION app.club_by_qr(p_token text)
  RETURNS TABLE (clinic_id uuid, organization_id uuid, name text, code text, status text, org_status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$
    SELECT c.id, c.organization_id, c.name::text, c.code::text, c.status::text, o.status::text
    FROM platform.clinics c JOIN platform.organizations o ON o.id = c.organization_id
    WHERE c.qr_token = p_token LIMIT 1
  $$;

-- A shared report link resolves to its club before any club is in scope.
CREATE OR REPLACE FUNCTION app.report_share_club(p_token_hash text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ SELECT s.clinic_id FROM app.report_shares s WHERE s.token_hash = p_token_hash LIMIT 1 $$;

-- A member's registration-status link resolves to its club the same way.
CREATE OR REPLACE FUNCTION app.registration_club(p_token_hash text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$ SELECT r.clinic_id FROM app.registration_requests r WHERE r.access_token_hash = p_token_hash LIMIT 1 $$;

-- MB-10: a member of another club in the same organisation scanned this
-- club's QR code. Returns only that club's name (never the member), so the
-- page can say "you're a member of Indiranagar" instead of making a duplicate.
CREATE OR REPLACE FUNCTION app.member_club_in_org(p_org uuid, p_this_club uuid, p_mobile text)
  RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
  AS $$
    SELECT c.name::text
    FROM app.members m JOIN platform.clinics c ON c.id = m.clinic_id
    WHERE c.organization_id = p_org AND m.clinic_id <> p_this_club AND m.mobile = p_mobile
      AND m.status = 'active' AND c.status = 'active'
    ORDER BY m.created_at DESC
    LIMIT 1
  $$;

REVOKE ALL ON FUNCTION org.find_admin_for_login(text), app.club_by_qr(text), app.report_share_club(text), app.registration_club(text), app.member_club_in_org(uuid, uuid, text) FROM PUBLIC;

GRANT USAGE ON SCHEMA app TO medflow_app, medflow_provisioner;
GRANT USAGE ON SCHEMA org TO medflow_app, medflow_provisioner;
GRANT USAGE ON SCHEMA platform TO medflow_app, medflow_platform, medflow_provisioner;
GRANT USAGE ON SCHEMA sys TO medflow_app, medflow_platform;
GRANT EXECUTE ON FUNCTION app.current_clinic_id(), app.current_user_id(), app.current_org_id() TO medflow_app, medflow_provisioner;
GRANT EXECUTE ON FUNCTION org.find_admin_for_login(text), app.club_by_qr(text), app.report_share_club(text), app.registration_club(text), app.member_club_in_org(uuid, uuid, text) TO medflow_app;

-- ---------------------------------------------------------------------------
-- Club data: RLS on every table in schema "app"
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t record;
  has_clinic boolean;
BEGIN
  FOR t IN
    SELECT c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app' AND c.relkind = 'r'
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'app' AND table_name = t.name AND column_name = 'clinic_id'
    ) INTO has_clinic;

    IF NOT has_clinic THEN
      RAISE EXCEPTION 'Table app.% has no clinic_id column; every app table must be club-scoped', t.name;
    END IF;

    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t.name);

    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON app.%I', t.name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON app.%I FOR ALL TO medflow_app
         USING (clinic_id = app.current_clinic_id())
         WITH CHECK (clinic_id = app.current_clinic_id())',
      t.name
    );

    EXECUTE format('REVOKE ALL ON app.%I FROM medflow_app, medflow_platform, medflow_provisioner', t.name);

    IF t.name IN ('audit_events', 'visit_credits', 'payments', 'member_consents') THEN
      EXECUTE format('GRANT SELECT, INSERT ON app.%I TO medflow_app', t.name);
    ELSIF t.name = 'assessment_corrections' THEN
      -- DELETE only for erasure: the guard below allows it once the assessment is gone.
      EXECUTE format('GRANT SELECT, INSERT, DELETE ON app.%I TO medflow_app', t.name);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO medflow_app', t.name);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Organisation data: RLS on every table in schema "org"
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t record;
  has_org boolean;
BEGIN
  FOR t IN
    SELECT c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'org' AND c.relkind = 'r'
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'org' AND table_name = t.name AND column_name = 'organization_id'
    ) INTO has_org;

    IF NOT has_org THEN
      RAISE EXCEPTION 'Table org.% has no organization_id column; every org table must be organisation-scoped', t.name;
    END IF;

    EXECUTE format('ALTER TABLE org.%I ENABLE ROW LEVEL SECURITY', t.name);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON org.%I', t.name);
    EXECUTE format(
      'CREATE POLICY org_isolation ON org.%I FOR ALL TO medflow_app
         USING (organization_id = app.current_org_id())
         WITH CHECK (organization_id = app.current_org_id())',
      t.name
    );
    EXECUTE format('REVOKE ALL ON org.%I FROM medflow_app, medflow_platform, medflow_provisioner', t.name);

    IF t.name = 'audit_events' THEN
      EXECUTE format('GRANT SELECT, INSERT ON org.%I TO medflow_app', t.name);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON org.%I TO medflow_app', t.name);
    END IF;

    -- Onboarding writes an organisation's first admin, settings and counters.
    EXECUTE format('DROP POLICY IF EXISTS provisioner_access ON org.%I', t.name);
    EXECUTE format('CREATE POLICY provisioner_access ON org.%I FOR ALL TO medflow_provisioner USING (true) WITH CHECK (true)', t.name);
    IF t.name = 'audit_events' THEN
      EXECUTE format('GRANT INSERT ON org.%I TO medflow_provisioner', t.name);
    ELSE
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON org.%I TO medflow_provisioner', t.name);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Provisioner: onboarding an organisation, adding a club, rescuing an admin.
-- Staff accounts, roles, club settings and starter data - never member data.
-- ---------------------------------------------------------------------------
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users', 'roles', 'role_permissions', 'user_roles', 'clinic_settings', 'club_rules',
    'clinic_counters', 'membership_plans', 'consent_notices', 'nutrition_reference_ranges'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS provisioner_access ON app.%I', tbl);
    EXECUTE format(
      'CREATE POLICY provisioner_access ON app.%I FOR ALL TO medflow_provisioner USING (true) WITH CHECK (true)',
      tbl
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON app.%I TO medflow_provisioner', tbl);
  END LOOP;

  DROP POLICY IF EXISTS provisioner_insert ON app.audit_events;
  CREATE POLICY provisioner_insert ON app.audit_events FOR INSERT TO medflow_provisioner WITH CHECK (true);
  GRANT INSERT ON app.audit_events TO medflow_provisioner;
END $$;

-- ---------------------------------------------------------------------------
-- Platform tables
-- ---------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM medflow_app, medflow_platform, medflow_provisioner;

GRANT SELECT, INSERT, UPDATE, DELETE ON platform.plans, platform.plan_modules TO medflow_platform;
GRANT SELECT, UPDATE ON platform.organizations, platform.clinics TO medflow_platform;
GRANT SELECT, INSERT, UPDATE ON platform.operators TO medflow_platform;
GRANT SELECT, INSERT ON platform.audit_events TO medflow_platform;
GRANT SELECT ON platform.clinic_usage, platform.organization_usage TO medflow_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform.plan_seat_limits, platform.clinic_seat_limits TO medflow_platform;
GRANT SELECT ON platform.clinic_role_usage TO medflow_platform;
-- What client organisations paid NuvaLyf (recorded by operators; corrections are new rows).
GRANT SELECT, INSERT ON platform.organization_payments TO medflow_platform;

-- Onboarding creates the organisation, its first admin and its clubs in one transaction.
GRANT SELECT, INSERT ON platform.organizations TO medflow_provisioner;
GRANT SELECT, INSERT, UPDATE ON platform.clinics TO medflow_provisioner;
GRANT SELECT ON platform.plans, platform.plan_modules TO medflow_provisioner;
GRANT INSERT ON platform.audit_events TO medflow_provisioner;

-- The app reads only what it needs to resolve a club, its organisation and modules.
GRANT SELECT (id, name, code, status, organization_id, qr_token, contact_name, contact_email, contact_phone, suspended_by, created_at)
  ON platform.clinics TO medflow_app;
GRANT UPDATE (name, contact_name, contact_email, contact_phone, qr_token, updated_at) ON platform.clinics TO medflow_app;
GRANT SELECT (id, name, code, status, plan_id, timezone, notice, read_only, paid_until, trial_ends_on) ON platform.organizations TO medflow_app;
GRANT SELECT ON platform.plan_modules TO medflow_app;
GRANT SELECT (id, name, max_clubs, max_admins) ON platform.plans TO medflow_app;
-- Its own account limits only (the view filters to the club in scope).
GRANT SELECT ON platform.current_clinic_seat_limits TO medflow_app, medflow_provisioner;

-- The app may update a club's own row only within its organisation (Admin panel).
ALTER TABLE platform.clinics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_read ON platform.clinics;
CREATE POLICY app_read ON platform.clinics FOR SELECT TO medflow_app USING (true);
DROP POLICY IF EXISTS app_update_own_org ON platform.clinics;
CREATE POLICY app_update_own_org ON platform.clinics FOR UPDATE TO medflow_app
  USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id());
DROP POLICY IF EXISTS platform_all ON platform.clinics;
CREATE POLICY platform_all ON platform.clinics FOR ALL TO medflow_platform USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS provisioner_all ON platform.clinics;
CREATE POLICY provisioner_all ON platform.clinics FOR ALL TO medflow_provisioner USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- Infrastructure
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON sys.rate_limits TO medflow_app, medflow_platform;
-- Admin "forgot password" links: created and used by the app before anyone is signed in.
GRANT SELECT, INSERT, UPDATE, DELETE ON sys.admin_password_resets TO medflow_app;

-- ---------------------------------------------------------------------------
-- Append-only records (block even the owner role)
-- ---------------------------------------------------------------------------
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'app.audit_events', 'platform.audit_events', 'org.audit_events',
    'app.visit_credits', 'app.payments', 'app.member_consents'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS append_only ON %s', tbl);
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION sys.reject_change()', tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS no_truncate ON %s', tbl);
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION sys.reject_change()', tbl);
  END LOOP;
END $$;

-- Assessment corrections are append-only too, except that erasing a member
-- (members:privacy) deletes their assessments and then these rows: a
-- correction may be deleted once its assessment no longer exists.
CREATE OR REPLACE FUNCTION app.guard_assessment_correction() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
  AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM app.nutrition_assessments a WHERE a.id = OLD.assessment_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on %.% is not allowed: table is append-only', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
REVOKE ALL ON FUNCTION app.guard_assessment_correction() FROM PUBLIC;
DROP TRIGGER IF EXISTS append_only ON app.assessment_corrections;
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON app.assessment_corrections FOR EACH ROW EXECUTE FUNCTION app.guard_assessment_correction();
DROP TRIGGER IF EXISTS no_truncate ON app.assessment_corrections;
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON app.assessment_corrections FOR EACH STATEMENT EXECUTE FUNCTION sys.reject_change();

-- ---------------------------------------------------------------------------
-- Billing guards
-- ---------------------------------------------------------------------------
-- Invoices are never deleted; an issued invoice's amounts are fixed (only what
-- has been paid moves), and a void invoice is final.
CREATE OR REPLACE FUNCTION app.guard_invoice() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoices cannot be deleted; void them instead' USING ERRCODE = 'MFL01';
  END IF;
  IF OLD.status = 'void' THEN
    RAISE EXCEPTION 'A void invoice cannot change' USING ERRCODE = 'MFL01';
  END IF;
  IF NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.discount IS DISTINCT FROM OLD.discount
     OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.member_id IS DISTINCT FROM OLD.member_id OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id THEN
    RAISE EXCEPTION 'An issued invoice''s amounts cannot change' USING ERRCODE = 'MFL01';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS invoices_guard ON app.invoices;
CREATE TRIGGER invoices_guard BEFORE UPDATE OR DELETE ON app.invoices
  FOR EACH ROW EXECUTE FUNCTION app.guard_invoice();

-- A closed visit stays closed.
CREATE OR REPLACE FUNCTION app.guard_visit() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Visits cannot be deleted' USING ERRCODE = 'MFL01';
  END IF;
  IF OLD.status = 'closed' AND (NEW.status <> 'closed' OR NEW.check_in_at IS DISTINCT FROM OLD.check_in_at
     OR NEW.check_out_at IS DISTINCT FROM OLD.check_out_at OR NEW.member_id IS DISTINCT FROM OLD.member_id) THEN
    RAISE EXCEPTION 'A closed visit cannot be reopened or re-timed' USING ERRCODE = 'MFL01';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS visit_sessions_guard ON app.visit_sessions;
CREATE TRIGGER visit_sessions_guard BEFORE UPDATE OR DELETE ON app.visit_sessions
  FOR EACH ROW EXECUTE FUNCTION app.guard_visit();
