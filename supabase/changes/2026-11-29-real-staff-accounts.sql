-- ==============================================================================
-- Real staff accounts
--
-- The test accounts become the Caritas Manila staff interviewed for the project
-- (docs/*interview transcript.pdf), in their real positions:
--
--   Rye Zotomayor       Financial Stewardship Division Head   -> Division Head
--   Vanessa Canale      Junior Fundraising Officer            -> Conversion Officer
--   Clarisse Cariaga    Senior Officer for Donor Retention    -> Retention Officer
--   Haychel Tordecilla  Senior Officer for Donor Care         -> Donor Care Officer
--   Micah Paro          Database Administrator for Donor Care -> Donor Care Officer
--   FSD Admin           Shared account of the student team    -> System Administrator
--
-- Existing sign-ins are renamed in place (same auth user), so nothing has to be
-- recreated. Fr. Anton C.T. Pascual stays a signatory with no sign-in.
-- The four student Division Head accounts and the placeholder officer names
-- ("Officer A. Tan", "Officer M. Cruz", "Officer J. Reyes") are removed.
--
-- Emails use @caritas.mnl, which is not a real domain, so no mail can reach anyone.
-- Passwords are NOT set here (never commit them): set them in the Supabase
-- dashboard, Authentication > Users.
--
-- Run before 2026-11-29-notifications.sql. Safe to run more than once.
-- ==============================================================================

BEGIN;

-- 1. Rename the test accounts (matched by their old or new email).
CREATE TEMP TABLE staff_map (old_email TEXT, new_email TEXT, full_name TEXT, job_title TEXT,
                             role user_role_enum, is_signatory BOOLEAN) ON COMMIT DROP;
INSERT INTO staff_map VALUES
  ('division.head@example.test',      'rye.zotomayor@caritas.mnl',      'Rye Zotomayor',      'Financial Stewardship Division Head',   'Division Head',        TRUE),
  ('conversion.officer@example.test', 'vanessa.canale@caritas.mnl',     'Vanessa Canale',     'Junior Fundraising Officer',            'Conversion Officer',   FALSE),
  ('retention.officer@example.test',  'clarisse.cariaga@caritas.mnl',   'Clarisse Cariaga',   'Senior Officer for Donor Retention',    'Retention Officer',    FALSE),
  ('donorcare.officer@example.test',  'haychel.tordecilla@caritas.mnl', 'Haychel Tordecilla', 'Senior Officer for Donor Care',         'Donor Care Officer',   FALSE),
  ('suspended.officer@example.test',  'micah.paro@caritas.mnl',         'Micah Paro',         'Database Administrator for Donor Care', 'Donor Care Officer',   FALSE),
  ('sys.admin@example.test',          'fsd.admin@caritas.mnl',          'FSD Admin',          'System Administrator',                  'System Administrator', FALSE);

UPDATE auth.users u
SET email = m.new_email,
    raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('user_role', m.role::text),
    updated_at = now()
FROM staff_map m
WHERE u.email IN (m.old_email, m.new_email);

UPDATE auth.identities i
SET identity_data = i.identity_data || jsonb_build_object('email', u.email),
    updated_at = now()
FROM auth.users u
JOIN staff_map m ON m.new_email = u.email
WHERE i.user_id = u.id AND i.provider = 'email';

UPDATE user_accounts ua
SET email_address = m.new_email,
    user_role = m.role,
    account_status = 'Active'
FROM staff_map m
WHERE ua.email_address IN (m.old_email, m.new_email);

UPDATE officer_profiles op
SET full_name = m.full_name,
    job_title = m.job_title,
    is_signatory = m.is_signatory
FROM staff_map m
JOIN user_accounts ua ON ua.email_address = m.new_email
WHERE op.user_id = ua.id;

-- 2. Remove the student Division Head accounts (cascades to user_accounts,
--    officer_profiles and their notifications).
DELETE FROM auth.users
WHERE email IN (
  'rupert_tabilin@dlsu.edu.ph',
  'joaquin_inigo_deguzman@dlsu.edu.ph',
  'theodore_dumpit@dlsu.edu.ph',
  'leon_pavino@dlsu.edu.ph'
);

-- 3. Every prospect belongs to the Conversion Officer, every donor to the Retention Officer.
UPDATE lead_prospects p
SET assigned_officer = 'Vanessa Canale',
    assigned_officer_id = (SELECT id FROM officer_profiles WHERE full_name = 'Vanessa Canale')
WHERE p.assigned_officer IS DISTINCT FROM 'Vanessa Canale'
   OR p.assigned_officer_id IS DISTINCT FROM (SELECT id FROM officer_profiles WHERE full_name = 'Vanessa Canale');

UPDATE donor_profiles
SET assigned_officer = 'Clarisse Cariaga'
WHERE assigned_officer IS DISTINCT FROM 'Clarisse Cariaga';

-- 4. Remove the placeholder officer names (no sign-in, no longer used).
DELETE FROM officer_profiles
WHERE user_id IS NULL
  AND full_name IN ('Officer A. Tan', 'Officer M. Cruz', 'Officer J. Reyes');

COMMIT;
