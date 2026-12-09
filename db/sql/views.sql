-- Aggregate views for the Super Admin console.
--
-- Owned by the migration role, so they can count across clubs, but they
-- expose counts only - never a row of member data. medflow_platform is granted
-- SELECT on these views (security.sql) and nothing in schema "app" or "org".
--
-- Recreated on every migrate.

DROP VIEW IF EXISTS platform.clinic_usage;
DROP VIEW IF EXISTS platform.organization_usage;
DROP VIEW IF EXISTS platform.clinic_role_usage;
DROP VIEW IF EXISTS platform.current_clinic_seat_limits;

CREATE VIEW platform.clinic_usage AS
SELECT
  c.id AS clinic_id,
  (SELECT count(*) FROM app.users u WHERE u.clinic_id = c.id)::int AS staff_total,
  (SELECT count(*) FROM app.users u WHERE u.clinic_id = c.id AND u.status = 'active')::int AS staff_active,
  (SELECT count(*) FROM app.members m WHERE m.clinic_id = c.id)::int AS members_total,
  greatest(
    (SELECT max(u.last_login_at) FROM app.users u WHERE u.clinic_id = c.id),
    (SELECT max(v.check_in_at) FROM app.visit_sessions v WHERE v.clinic_id = c.id)
  ) AS last_activity_at
FROM platform.clinics c;

CREATE VIEW platform.organization_usage AS
SELECT
  o.id AS organization_id,
  (SELECT count(*) FROM platform.clinics c WHERE c.organization_id = o.id)::int AS clubs_total,
  (SELECT count(*) FROM platform.clinics c WHERE c.organization_id = o.id AND c.status = 'active')::int AS clubs_active,
  (SELECT count(*) FROM org.admins a WHERE a.organization_id = o.id)::int AS admins_total,
  (SELECT count(*) FROM app.members m JOIN platform.clinics c ON c.id = m.clinic_id WHERE c.organization_id = o.id)::int AS members_total,
  (SELECT max(a.last_login_at) FROM org.admins a WHERE a.organization_id = o.id) AS last_admin_login_at
FROM platform.organizations o;

-- Active staff accounts per club and role, for account limits (counts only).
CREATE VIEW platform.clinic_role_usage AS
SELECT u.clinic_id, r.key AS role_key, count(DISTINCT u.id)::int AS active_users
FROM app.users u
JOIN app.user_roles ur ON ur.user_id = u.id
JOIN app.roles r ON r.id = ur.role_id
WHERE u.status = 'active'
GROUP BY u.clinic_id, r.key;

-- The club in scope's account limits: its own limit for a role if the
-- platform set one, otherwise its organisation's plan's. Filtered to the club
-- in the session, so the app role never sees another club's limits.
CREATE VIEW platform.current_clinic_seat_limits WITH (security_barrier = true) AS
SELECT k.role_key,
       CASE WHEN cl.role_key IS NOT NULL THEN cl.max_users ELSE pl.max_users END AS max_users
FROM platform.clinics c
JOIN platform.organizations o ON o.id = c.organization_id
CROSS JOIN LATERAL (
  SELECT p.role_key FROM platform.plan_seat_limits p WHERE p.plan_id = o.plan_id
  UNION
  SELECT s.role_key FROM platform.clinic_seat_limits s WHERE s.clinic_id = c.id
) k
LEFT JOIN platform.plan_seat_limits pl ON pl.plan_id = o.plan_id AND pl.role_key = k.role_key
LEFT JOIN platform.clinic_seat_limits cl ON cl.clinic_id = c.id AND cl.role_key = k.role_key
WHERE c.id = nullif(current_setting('app.clinic_id', true), '')::uuid;
