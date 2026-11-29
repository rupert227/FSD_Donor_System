-- Staff accounts: the Caritas Manila staff interviewed for the project, in their
-- real positions, plus the shared student admin. Emails and roles only, never passwords.
-- @caritas.mnl is not a real domain, so no mail can reach anyone.
-- Before running: create each user in the Supabase dashboard
-- (Authentication > Users > Add user > Create new user, tick "Auto Confirm User").
-- Then run this, and supabase/changes/2026-11-29-real-staff-accounts.sql for the
-- officer profiles (names and job titles). Safe to run again.

INSERT INTO user_accounts (email_address, user_role, account_status, auth_user_id)
SELECT v.email, v.role::user_role_enum, v.status::account_status_enum, u.id
FROM (VALUES
  ('rye.zotomayor@caritas.mnl',      'Division Head',        'Active'),
  ('vanessa.canale@caritas.mnl',     'Conversion Officer',   'Active'),
  ('clarisse.cariaga@caritas.mnl',   'Retention Officer',    'Active'),
  ('haychel.tordecilla@caritas.mnl', 'Donor Care Officer',   'Active'),
  ('micah.paro@caritas.mnl',         'Donor Care Officer',   'Active'),
  ('fsd.admin@caritas.mnl',          'System Administrator', 'Active')
) AS v(email, role, status)
JOIN auth.users u ON u.email = v.email
ON CONFLICT (email_address) DO UPDATE
  SET user_role = EXCLUDED.user_role,
      account_status = EXCLUDED.account_status,
      auth_user_id = EXCLUDED.auth_user_id;

-- Copy each role into the Supabase user's metadata, so the app can read it from the sign-in token.
-- user_accounts.user_role stays the source of truth.
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('user_role', ua.user_role::text)
FROM user_accounts ua
WHERE ua.auth_user_id = u.id;
