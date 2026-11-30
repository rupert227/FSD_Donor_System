-- ==============================================================================
-- DTI0-30: send_thank_you_letter() and the lock on sent thank-you letters
-- File: supabase/changes/2026-11-30-send-thank-you-letter.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-30-thank-you-letters.sql
-- (it needs the thank_you_letters table). Safe to run again.
-- ==============================================================================
-- (Everything below is mirrored in supabase/schema.sql.)

-- ------------------------------------------------------------------
-- 1. Lock: a thank-you letter that is already Sent cannot be changed any more.
--    The letter, the amount and the dispatch details are locked. The only change allowed
--    is Postgres clearing created_by (ON DELETE SET NULL) when the officer's account is deleted,
--    plus the updated_at stamp that goes with it.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_thank_you_letter_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent'
     AND (to_jsonb(NEW) - 'created_by' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'created_by' - 'updated_at') THEN
    RAISE EXCEPTION 'Thank-you letter % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_thank_you_letter_changes ON thank_you_letters;
CREATE TRIGGER trigger_block_sent_thank_you_letter_changes
  BEFORE UPDATE ON thank_you_letters
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_thank_you_letter_changes();

-- ------------------------------------------------------------------
-- 2. send_thank_you_letter(): in ONE transaction
--      a) check the letter is still Generated and its transaction is in Dispatch Preparation
--         (or already Transaction Finalized),
--      b) refuse an email send when the donor has no valid email address,
--      c) mark the letter Sent, stamp the time and save the email subject and message,
--      d) finalize the transaction: status Transaction Finalized, fulfillment_date = today (Manila),
--         keeping a fulfillment_date that is already set,
--      e) add a line to the donor's history (donor_outreach_activities).
--    The delivery is NOT a parameter: the letter already holds it (the letter text depends on it).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Receipt screen's server action: supabase.rpc('send_thank_you_letter', {...}).
--    Runs as the caller, so the thank_you_letters policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_thank_you_letter(
  p_letter_id BIGINT,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS thank_you_letters
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  letter thank_you_letters;
  sent thank_you_letters;
  tx transactions;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
  by_email BOOLEAN;
BEGIN
  -- FOR UPDATE locks the row, and a role without the update policy simply finds nothing.
  SELECT * INTO letter FROM thank_you_letters WHERE id = p_letter_id FOR UPDATE;
  IF NOT FOUND OR letter.status <> 'Generated' THEN
    RAISE EXCEPTION 'Thank-you letter % was not found, was already sent, or you are not allowed to send it', p_letter_id;
  END IF;

  SELECT * INTO tx FROM transactions WHERE id = letter.transaction_id FOR UPDATE;
  IF tx.treasury_clearance_status NOT IN ('Dispatch Preparation', 'Transaction Finalized') THEN
    RAISE EXCEPTION 'Transaction % is no longer ready for dispatch, so its thank-you letter cannot be sent', tx.id;
  END IF;

  SELECT dp.email_address, dp.engagement_status
    INTO donor_email, donor_status
    FROM donor_profiles dp
   WHERE dp.id = tx.donor_id;

  -- An emailed PDF needs an address to go to. Checked before anything is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  by_email := letter.delivery_preference = 'Email PDF (Softcopy)';
  IF by_email AND (donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') THEN
    RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or go back and regenerate the letter with Postal Mail or Hand Delivered.';
  END IF;

  UPDATE thank_you_letters
     SET status = 'Sent',
         dispatched_at = NOW(),
         email_subject = CASE WHEN by_email THEN p_email_subject END,
         email_body = CASE WHEN by_email THEN p_email_body END
   WHERE id = p_letter_id
   RETURNING * INTO sent;

  -- Sending finalizes the transaction. A fulfillment_date that is already set is kept.
  UPDATE transactions
     SET treasury_clearance_status = 'Transaction Finalized',
         fulfillment_date = COALESCE(fulfillment_date, (NOW() AT TIME ZONE 'Asia/Manila')::date)
   WHERE id = tx.id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  -- The donor's status stays as it is; the history line records what it was at the time.
  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    tx.donor_id,
    donor_status,
    'Thank-you letter (OR No. ' || tx.official_receipt_no || ') sent by ' || letter.delivery_preference::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) TO authenticated;
