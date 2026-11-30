-- ==============================================================================
-- Every officer can see proposals; Donor Care can also work on them
-- File: supabase/changes/2026-12-01-proposals-donor-care-access.sql
--
-- Only Conversion Officers, the Division Head and the System Administrator could
-- read proposals, so any other officer opening a prospect saw no proposal at all
-- ("Draft" / "Generate Proposal" on prospects whose proposal was already sent).
-- Now every signed-in officer can read them, and Donor Care Officers, who have
-- write access to every module (src/lib/access.ts), can create and update them.
-- ==============================================================================

BEGIN;

ALTER POLICY "Conversion roles can read proposals" ON proposals
  USING (jwt_user_role() = ANY (ARRAY['Conversion Officer', 'Retention Officer', 'Donor Care Officer', 'Division Head', 'System Administrator']));

ALTER POLICY "Conversion roles can create proposals" ON proposals
  WITH CHECK (
    jwt_user_role() = ANY (ARRAY['Conversion Officer', 'Donor Care Officer', 'Division Head', 'System Administrator'])
    AND status = 'Generated'::proposal_status_enum
    AND dispatched_at IS NULL
  );

ALTER POLICY "Conversion roles can update proposals" ON proposals
  USING (jwt_user_role() = ANY (ARRAY['Conversion Officer', 'Donor Care Officer', 'Division Head', 'System Administrator']))
  WITH CHECK (jwt_user_role() = ANY (ARRAY['Conversion Officer', 'Donor Care Officer', 'Division Head', 'System Administrator']));

COMMIT;
