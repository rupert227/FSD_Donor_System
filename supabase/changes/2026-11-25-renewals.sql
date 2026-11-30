-- ==============================================================================
-- DTI0-25: saved renewal letters + generate_renewal()
-- File: supabase/changes/2026-11-25-renewals.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-12-proposals-backend.sql
-- (it reuses jwt_user_role() and update_updated_at_column()). Safe to run again.
-- ==============================================================================

-- ------------------------------------------------------------------
-- 1. renewals: one row per generated renewal letter (a snapshot of the final text).
--    Same shape as proposals, but it points at a donor instead of a prospect.
--    The dispatch columns stay empty until DTI0-32 (Send Renewal).
-- ------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE renewal_status_enum AS ENUM ('Generated', 'Sent');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS renewals (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES donor_profiles(id) ON DELETE RESTRICT,
  template_id VARCHAR(50) NOT NULL,
  letter_date DATE NOT NULL,
  signatory_name VARCHAR(100) NOT NULL,
  signatory_title VARCHAR(100),
  letter_text TEXT NOT NULL,
  -- The amount shown in the letter (starts as the donor's latest pledge; the officer may edit it).
  renewal_amount DECIMAL(14,2),
  status renewal_status_enum NOT NULL DEFAULT 'Generated',
  delivery_preference delivery_preference_enum,
  dispatched_at TIMESTAMPTZ,
  email_subject VARCHAR(200),
  email_body TEXT,
  created_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  file_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_renewals_donor_id ON renewals(donor_id);

DROP TRIGGER IF EXISTS trigger_update_renewals ON renewals;
CREATE TRIGGER trigger_update_renewals
  BEFORE UPDATE ON renewals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- created_by is set by the database from the signed-in user, so the browser cannot fake it.
CREATE OR REPLACE FUNCTION public.set_renewal_created_by()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_by := (SELECT id FROM user_accounts WHERE auth_user_id = auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_set_renewal_created_by ON renewals;
CREATE TRIGGER trigger_set_renewal_created_by
  BEFORE INSERT ON renewals
  FOR EACH ROW EXECUTE FUNCTION public.set_renewal_created_by();

-- ------------------------------------------------------------------
-- 2. Row-level security: only the Retention module's roles can read or write renewals.
--    (The proxy already blocks the pages; this protects the data itself.)
-- ------------------------------------------------------------------
ALTER TABLE renewals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Retention roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention roles can update renewals" ON renewals;

CREATE POLICY "Retention roles can read renewals"
  ON renewals FOR SELECT TO authenticated
  USING (public.jwt_user_role() IN ('Retention Officer', 'Division Head', 'System Administrator'));

-- A new renewal always starts as Generated; it becomes Sent only through DTI0-32's send function.
CREATE POLICY "Retention roles can create renewals"
  ON renewals FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Retention Officer', 'Division Head', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Retention roles can update renewals"
  ON renewals FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Retention Officer', 'Division Head', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Retention Officer', 'Division Head', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.

-- ------------------------------------------------------------------
-- 3. generate_renewal(): in ONE transaction
--      a) save the letter,
--      b) move the donor forward to 'Renewal Started' (panel revision 6),
--      c) add a line to the donor's history (donor_outreach_activities).
--    Called by the builder: supabase.rpc('generate_renewal', {...}).
--    Runs as the caller, so the policies above decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_renewal(
  p_donor_id BIGINT,
  p_template_id TEXT,
  p_letter_date DATE,
  p_signatory_name TEXT,
  p_signatory_title TEXT,
  p_letter_text TEXT,
  p_renewal_amount NUMERIC DEFAULT NULL
)
RETURNS renewals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  saved renewals;
  new_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
BEGIN
  -- Fail early if the donor does not exist (the foreign key would also catch it).
  IF NOT EXISTS (SELECT 1 FROM donor_profiles WHERE id = p_donor_id) THEN
    RAISE EXCEPTION 'Donor % was not found', p_donor_id;
  END IF;

  INSERT INTO renewals (
    donor_id, template_id, letter_date, signatory_name, signatory_title,
    letter_text, renewal_amount
  )
  VALUES (
    p_donor_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title,
    p_letter_text, p_renewal_amount
  )
  RETURNING * INTO saved;

  -- Only move forward: Renewal Started and Recommitted donors stay where they are.
  UPDATE donor_profiles
  SET engagement_status = 'Renewal Started'
  WHERE id = p_donor_id
    AND engagement_status IN ('Uncontacted', 'Followed-up', 'Lapsed Donor');

  SELECT engagement_status INTO new_status FROM donor_profiles WHERE id = p_donor_id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    p_donor_id,
    new_status,
    'Renewal letter generated' ||
      CASE WHEN p_renewal_amount IS NOT NULL
           THEN ' (PHP ' || to_char(p_renewal_amount, 'FM999,999,999,990.00') || ')'
           ELSE '' END,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN saved;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_renewal(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_renewal(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;
