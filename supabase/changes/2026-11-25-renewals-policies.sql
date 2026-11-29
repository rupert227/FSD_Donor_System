-- DTI0-25: align renewals policies with src/lib/access.ts (canWrite).
-- Run once in the Supabase SQL editor, AFTER 2026-11-25-renewals.sql. Safe to run again.
-- Read: every signed-in role (cross-unit read access). Write: Retention Officer,
-- Donor Care Officer and System Administrator. Division Head is read-only.

DROP POLICY IF EXISTS "Retention roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can update renewals" ON renewals;
DROP POLICY IF EXISTS "Signed-in roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can update renewals" ON renewals;

CREATE POLICY "Signed-in roles can read renewals"
  ON renewals FOR SELECT TO authenticated
  USING (true);

-- A new renewal always starts as Generated; it becomes Sent only through the send function (DTI0-32).
CREATE POLICY "Retention writers can create renewals"
  ON renewals FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Retention writers can update renewals"
  ON renewals FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.
