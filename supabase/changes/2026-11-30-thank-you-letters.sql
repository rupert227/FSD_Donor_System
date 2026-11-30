-- ==============================================================================
-- DTI0-28: saved thank-you letters + generate_thank_you_letter()
-- File: supabase/changes/2026-11-30-thank-you-letters.sql
-- Run once in the Supabase SQL editor, AFTER 2026-11-12-proposals-backend.sql
-- (it reuses jwt_user_role() and update_updated_at_column()). Safe to run again.
-- ==============================================================================
-- (Everything below is mirrored in supabase/schema.sql.)

-- ------------------------------------------------------------------
-- 1. thank_you_letters: one row per generated thank-you letter (a snapshot of the final text).
--    Same shape as renewals, but it points at a transaction instead of a donor.
--    The dispatch columns stay empty until DTI0-30 (Send Receipt).
-- ------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE thank_you_letter_status_enum AS ENUM ('Generated', 'Sent');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS thank_you_letters (
  id BIGSERIAL PRIMARY KEY,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
  template_id VARCHAR(50) NOT NULL,
  letter_date DATE NOT NULL,
  signatory_name VARCHAR(100) NOT NULL,
  signatory_title VARCHAR(100),
  letter_text TEXT NOT NULL,
  -- The amount the letter thanks the donor for. The database copies it from
  -- transactions.amount_collected, so the browser cannot send a different number.
  cleared_amount DECIMAL(14,2),
  status thank_you_letter_status_enum NOT NULL DEFAULT 'Generated',
  delivery_preference delivery_preference_enum NOT NULL DEFAULT 'Email PDF (Softcopy)',
  dispatched_at TIMESTAMPTZ,
  email_subject VARCHAR(200),
  email_body TEXT,
  created_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_thank_you_letters_transaction_id ON thank_you_letters(transaction_id);

-- At most ONE unsent letter per transaction, enforced by the database itself.
CREATE UNIQUE INDEX IF NOT EXISTS uq_thank_you_letters_one_open
  ON thank_you_letters (transaction_id) WHERE status = 'Generated';

DROP TRIGGER IF EXISTS trigger_update_thank_you_letters ON thank_you_letters;
CREATE TRIGGER trigger_update_thank_you_letters
  BEFORE UPDATE ON thank_you_letters
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- created_by is set by the database from the signed-in user, so the browser cannot fake it.
CREATE OR REPLACE FUNCTION public.set_thank_you_letter_created_by()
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

DROP TRIGGER IF EXISTS trigger_set_thank_you_letter_created_by ON thank_you_letters;
CREATE TRIGGER trigger_set_thank_you_letter_created_by
  BEFORE INSERT ON thank_you_letters
  FOR EACH ROW EXECUTE FUNCTION public.set_thank_you_letter_created_by();

-- ------------------------------------------------------------------
-- 2. Row-level security: only Donor Care Officer and System Administrator can write letters;
--    Division Head can also read them. (The proxy already blocks the pages; this protects the data.)
-- ------------------------------------------------------------------
ALTER TABLE thank_you_letters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Care roles can read thank-you letters" ON thank_you_letters;
DROP POLICY IF EXISTS "Care roles can create thank-you letters" ON thank_you_letters;
DROP POLICY IF EXISTS "Care roles can update thank-you letters" ON thank_you_letters;

CREATE POLICY "Care roles can read thank-you letters"
  ON thank_you_letters FOR SELECT TO authenticated
  USING (public.jwt_user_role() IN ('Donor Care Officer', 'Division Head', 'System Administrator'));

-- A new letter always starts as Generated; it becomes Sent only through DTI0-30's send function.
CREATE POLICY "Care roles can create thank-you letters"
  ON thank_you_letters FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Donor Care Officer', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Care roles can update thank-you letters"
  ON thank_you_letters FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Donor Care Officer', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Donor Care Officer', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.

-- ------------------------------------------------------------------
-- 3. generate_thank_you_letter(): in ONE transaction
--      a) check the transaction is in Dispatch Preparation with a real OR no.,
--      b) save the letter, or update the transaction's one open (Generated) letter.
--    It does NOT change the transaction and writes no history line.
--    Called by the builder: supabase.rpc('generate_thank_you_letter', {...}).
--    Runs as the caller, so the policies above decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_thank_you_letter(
  p_transaction_id BIGINT,
  p_template_id TEXT,
  p_letter_date DATE,
  p_signatory_name TEXT,
  p_signatory_title TEXT,
  p_letter_text TEXT,
  p_delivery delivery_preference_enum
)
RETURNS thank_you_letters
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  tx transactions;
  saved thank_you_letters;
BEGIN
  SELECT * INTO tx FROM transactions WHERE id = p_transaction_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction % was not found', p_transaction_id;
  END IF;

  -- Only a transaction that is waiting for its letter: Dispatch Preparation, with a real OR no.
  IF tx.treasury_clearance_status <> 'Dispatch Preparation'
     OR tx.official_receipt_no LIKE 'PENDING-%' THEN
    RAISE EXCEPTION 'Only transactions in Dispatch Preparation can get a thank-you letter';
  END IF;

  -- A second click (or a second officer) updates the one open letter instead of adding another.
  INSERT INTO thank_you_letters (
    transaction_id, template_id, letter_date, signatory_name, signatory_title,
    letter_text, cleared_amount, delivery_preference
  )
  VALUES (
    p_transaction_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title,
    p_letter_text, tx.amount_collected, p_delivery
  )
  ON CONFLICT (transaction_id) WHERE status = 'Generated'
  DO UPDATE SET
    template_id = EXCLUDED.template_id,
    letter_date = EXCLUDED.letter_date,
    signatory_name = EXCLUDED.signatory_name,
    signatory_title = EXCLUDED.signatory_title,
    letter_text = EXCLUDED.letter_text,
    cleared_amount = EXCLUDED.cleared_amount,
    delivery_preference = EXCLUDED.delivery_preference
  RETURNING * INTO saved;

  RETURN saved;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_thank_you_letter(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, delivery_preference_enum) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_thank_you_letter(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, delivery_preference_enum) TO authenticated;
