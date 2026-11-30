-- ==============================================================================
-- DTI0-32: send_renewal() and the lock on sent renewals
-- File: supabase/changes/2026-11-30-send-renewal.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-25-renewals.sql and the renewals
-- policies in supabase/schema.sql. Safe to run again.
-- ==============================================================================
-- (Everything below is mirrored in supabase/schema.sql.)

-- ------------------------------------------------------------------
-- 1. Lock: a renewal that is already Sent cannot be changed any more.
--    The letter, the amounts and the dispatch details are locked. The only change allowed
--    is Postgres clearing created_by (ON DELETE SET NULL) when the officer's account is deleted,
--    plus the updated_at stamp that goes with it.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_renewal_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent'
     AND (to_jsonb(NEW) - 'created_by' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'created_by' - 'updated_at') THEN
    RAISE EXCEPTION 'Renewal % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_renewal_changes ON renewals;
CREATE TRIGGER trigger_block_sent_renewal_changes
  BEFORE UPDATE ON renewals
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_renewal_changes();

-- ------------------------------------------------------------------
-- 2. send_renewal(): in ONE transaction
--      a) refuse an email send when the donor has no valid email address,
--      b) mark the renewal Sent (only if it is still Generated) and stamp the time,
--      c) add a line to the donor's history (donor_outreach_activities).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Renewal screen's server action: supabase.rpc('send_renewal', {...}).
--    Runs as the caller, so the renewals policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_renewal(
  p_renewal_id BIGINT,
  p_delivery delivery_preference_enum,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS renewals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sent renewals;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
BEGIN
  -- An emailed PDF needs an address to go to. Checked first, so nothing is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  IF p_delivery = 'Email PDF (Softcopy)' THEN
    SELECT dp.email_address INTO donor_email
    FROM renewals r
    JOIN donor_profiles dp ON dp.id = r.donor_id
    WHERE r.id = p_renewal_id;

    IF donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
      RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or choose Postal Mail or Hand Delivered.';
    END IF;
  END IF;

  UPDATE renewals
  SET status = 'Sent',
      delivery_preference = p_delivery,
      dispatched_at = NOW(),
      email_subject = p_email_subject,
      email_body = p_email_body
  WHERE id = p_renewal_id AND status = 'Generated'
  RETURNING * INTO sent;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Renewal % was not found, was already sent, or you are not allowed to send it', p_renewal_id;
  END IF;

  -- The donor's status stays as it is; the history line records what it was at the time.
  SELECT engagement_status INTO donor_status FROM donor_profiles WHERE id = sent.donor_id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    sent.donor_id,
    donor_status,
    'Renewal letter sent by ' || p_delivery::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) TO authenticated;
