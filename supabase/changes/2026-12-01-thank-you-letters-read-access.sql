-- ==============================================================================
-- Every officer can see thank-you letters
-- File: supabase/changes/2026-12-01-thank-you-letters-read-access.sql
--
-- Only Donor Care Officers, the Division Head and the System Administrator could
-- read thank-you letters. Like proposals and renewals, every officer can now see
-- them; creating and sending stays with Donor Care and the System Administrator.
-- ==============================================================================

ALTER POLICY "Care roles can read thank-you letters" ON thank_you_letters
  USING (jwt_user_role() = ANY (ARRAY['Conversion Officer', 'Retention Officer', 'Donor Care Officer', 'Division Head', 'System Administrator']));
