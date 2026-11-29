-- ==============================================================================
-- Working notifications
--
-- Run 2026-11-29-real-staff-accounts.sql first: it gives every prospect and donor a
-- real officer, which is how these notifications find their recipient.
--
-- 1. One notification row per recipient (notifications.user_id), so read state is
--    per person and each person sees only their own (RLS).
-- 2. The database writes the notifications (triggers), so every path that changes a
--    record (form, pipeline board, SQL) notifies the same way:
--      - prospect or donor assigned to you              -> that officer
--      - prospect marked Secured Donor                  -> Donor Care + Division Heads
--      - transaction recorded / finalized for a donor   -> the donor's officer and the
--                                                          officer who secured them
--      - donor became Lapsed                            -> the donor's officer + Division Heads
--      - donor Recommitted                              -> Division Heads
-- 3. Time-based reminders come from generate_notification_reminders(), which the app
--    calls when it loads notifications (no scheduler needed). Each reminder has an
--    event_key, so it is created once, and is dated from when it came due:
--      - prospect / donor follow-up due today (8 AM that day) or overdue (8 AM the
--        day after; last 30 days)                                   -> its officer
--      - proposal sent 2 days ago, prospect still at Proposal Sent   -> confirm receipt
--      - proposal sent 7 days ago, still at Proposal Sent            -> check board approval
--      - transaction in the same clearance stage for 3+ days         -> Donor Care + Division Heads
--
-- Every message is one short, generic sentence for its type (title + two lines in
-- the pane): the record's name, and a date, amount or stage only where needed.
--
-- Safe to run more than once.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Notifications table: per recipient, idempotent reminders
-- ------------------------------------------------------------------------------
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS event_key TEXT;

-- The old rows were broadcasts with no recipient; they cannot be shown to anyone.
DELETE FROM notifications WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_event
  ON notifications(user_id, event_key);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 2. Helpers
-- ------------------------------------------------------------------------------

-- The signed-in user's user_accounts.id (NULL for the service role).
CREATE OR REPLACE FUNCTION public.current_account_id()
RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM user_accounts WHERE auth_user_id = auth.uid()
$$;

-- "Today" for the office, not the server (UTC).
CREATE OR REPLACE FUNCTION public.manila_today()
RETURNS DATE LANGUAGE sql STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Manila')::date
$$;

-- 8:00 AM office time on a date: when a date-based reminder "arrives".
CREATE OR REPLACE FUNCTION public.manila_morning(d DATE)
RETURNS TIMESTAMPTZ LANGUAGE sql IMMUTABLE
AS $$
  SELECT (d + TIME '08:00') AT TIME ZONE 'Asia/Manila'
$$;

-- "Nov 27"
CREATE OR REPLACE FUNCTION public.short_date(d DATE)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$
  SELECT to_char(d, 'Mon FMDD')
$$;

CREATE OR REPLACE FUNCTION public.peso(amount NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$
  SELECT '₱' || to_char(COALESCE(amount, 0), 'FM999,999,999,990.00')
$$;

-- The active account of the officer with this name, if any.
CREATE OR REPLACE FUNCTION public.officer_account_id(officer_name TEXT)
RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT ua.id
  FROM officer_profiles op
  JOIN user_accounts ua ON ua.id = op.user_id
  WHERE op.full_name = officer_name AND ua.account_status = 'Active'
  LIMIT 1
$$;

-- Active accounts with any of these roles.
CREATE OR REPLACE FUNCTION public.role_account_ids(roles TEXT[])
RETURNS BIGINT[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(array_agg(id), '{}')
  FROM user_accounts
  WHERE user_role::text = ANY(roles) AND account_status = 'Active'
$$;

-- Sends one notification to each recipient. Skips NULLs, duplicates and the person
-- who caused it (they already know; reminders pass p_skip_actor = FALSE).
-- With an event_key, an existing one is kept. p_created_at dates a reminder from
-- when it came due (not when it was generated); it is never in the future.
DROP FUNCTION IF EXISTS public.notify(BIGINT[], TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, BOOLEAN);
CREATE OR REPLACE FUNCTION public.notify(
  recipients BIGINT[],
  p_title TEXT,
  p_message TEXT,
  p_module TEXT,
  p_type TEXT,
  p_is_alert BOOLEAN DEFAULT FALSE,
  p_link_url TEXT DEFAULT NULL,
  p_event_key TEXT DEFAULT NULL,
  p_skip_actor BOOLEAN DEFAULT TRUE,
  p_created_at TIMESTAMPTZ DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  actor BIGINT := public.current_account_id();
  at TIMESTAMPTZ := LEAST(COALESCE(p_created_at, now()), now());
BEGIN
  INSERT INTO notifications (user_id, title, message, module, type, is_alert, link_url, event_key, created_at, updated_at)
  SELECT DISTINCT r, left(p_title, 150), p_message, p_module, p_type, p_is_alert, p_link_url, p_event_key, at, at
  FROM unnest(recipients) AS r
  WHERE r IS NOT NULL AND (NOT p_skip_actor OR actor IS NULL OR r <> actor)
  ON CONFLICT (user_id, event_key) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.notify(BIGINT[], TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- Each person sees and marks only their own.
DROP POLICY IF EXISTS "Allow authenticated users full access to notifications" ON notifications;
DROP POLICY IF EXISTS "Users read their own notifications" ON notifications;
DROP POLICY IF EXISTS "Users mark their own notifications read" ON notifications;

CREATE POLICY "Users read their own notifications"
  ON notifications FOR SELECT TO authenticated
  USING (user_id = public.current_account_id());

CREATE POLICY "Users mark their own notifications read"
  ON notifications FOR UPDATE TO authenticated
  USING (user_id = public.current_account_id())
  WITH CHECK (user_id = public.current_account_id());

-- No INSERT or DELETE policy: only the functions below (SECURITY DEFINER) write rows.

-- ------------------------------------------------------------------------------
-- 3. Event triggers
-- ------------------------------------------------------------------------------

-- Prospects: assigned to you; Secured Donor hand-off to Donor Care.
CREATE OR REPLACE FUNCTION public.notify_lead_prospect_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.assigned_officer IS DISTINCT FROM OLD.assigned_officer THEN
    PERFORM public.notify(
      ARRAY[public.officer_account_id(NEW.assigned_officer)],
      'New prospect assigned',
      format('%s has been assigned to you.', NEW.prospect_name),
      'Donor Conversion', 'assignment', FALSE,
      '/donor-conv/prospects/edit-prospect?id=' || NEW.id);
  END IF;

  IF NEW.pipeline_status = 'Secured Donor'
     AND (TG_OP = 'INSERT' OR OLD.pipeline_status IS DISTINCT FROM 'Secured Donor') THEN
    PERFORM public.notify(
      public.role_account_ids(ARRAY['Donor Care Officer', 'Division Head']),
      'Donor secured',
      format('%s was secured. Record the transaction once the donation arrives.', NEW.prospect_name),
      'Donor Care', 'care_notice', TRUE, '/donor-care/transactions/add-transaction',
      'lead-secured:' || NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_notify_lead_prospects ON lead_prospects;
CREATE TRIGGER trigger_notify_lead_prospects
  AFTER INSERT OR UPDATE OF assigned_officer, pipeline_status ON lead_prospects
  FOR EACH ROW EXECUTE FUNCTION public.notify_lead_prospect_change();

-- Donors: assigned to you; lapsed (alert); recommitted (Division Heads).
CREATE OR REPLACE FUNCTION public.notify_donor_profile_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  link TEXT := '/donor-retn/donors/edit-donor?id=' || NEW.id;
  officer BIGINT := public.officer_account_id(NEW.assigned_officer);
BEGIN
  IF TG_OP = 'INSERT' OR NEW.assigned_officer IS DISTINCT FROM OLD.assigned_officer THEN
    PERFORM public.notify(
      ARRAY[officer],
      'New donor assigned',
      format('%s has been assigned to you.', NEW.donor_name),
      'Donor Retention', 'assignment', FALSE, link);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.engagement_status IS DISTINCT FROM OLD.engagement_status THEN
    IF NEW.engagement_status = 'Lapsed Donor' THEN
      PERFORM public.notify(
        ARRAY[officer] || public.role_account_ids(ARRAY['Division Head']),
        'Donor lapsed',
        format('%s is now marked as a lapsed donor.', NEW.donor_name),
        'Donor Retention', 'lapsed', TRUE, link);
    ELSIF NEW.engagement_status = 'Recommitted' THEN
      PERFORM public.notify(
        public.role_account_ids(ARRAY['Division Head']),
        'Donor recommitted',
        format('%s has recommitted their support.', NEW.donor_name),
        'Donor Retention', 'recommitted', FALSE, link);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_notify_donor_profiles ON donor_profiles;
CREATE TRIGGER trigger_notify_donor_profiles
  AFTER INSERT OR UPDATE OF assigned_officer, engagement_status ON donor_profiles
  FOR EACH ROW EXECUTE FUNCTION public.notify_donor_profile_change();

-- Transactions: tell the officers who own the donor that Donor Care recorded it,
-- and again when it is finalized.
CREATE OR REPLACE FUNCTION public.notify_transaction_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  d donor_profiles%ROWTYPE;
  lead_officer TEXT;
  owners BIGINT[];
  link TEXT := '/donor-care/transactions/edit-transaction?id=' || NEW.id;
BEGIN
  SELECT * INTO d FROM donor_profiles WHERE id = NEW.donor_id;
  SELECT assigned_officer INTO lead_officer FROM lead_prospects WHERE id = d.converted_from_lead_id;
  owners := ARRAY[public.officer_account_id(d.assigned_officer), public.officer_account_id(lead_officer)];

  IF TG_OP = 'INSERT' THEN
    PERFORM public.notify(
      owners,
      'Donation recorded',
      format('A %s donation from %s was recorded.',
             public.peso(GREATEST(NEW.amount_collected, NEW.amount_pledge)), d.donor_name),
      'Donor Care', 'receipt', FALSE, link, 'tx-recorded:' || NEW.id);
  ELSIF NEW.treasury_clearance_status = 'Transaction Finalized'
        AND OLD.treasury_clearance_status IS DISTINCT FROM 'Transaction Finalized' THEN
    PERFORM public.notify(
      owners,
      'Donation finalized',
      format('The donation from %s is finalized and its receipt was sent.', d.donor_name),
      'Donor Care', 'receipt', FALSE, link, 'tx-finalized:' || NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_notify_transactions ON transactions;
CREATE TRIGGER trigger_notify_transactions
  AFTER INSERT OR UPDATE OF treasury_clearance_status ON transactions
  FOR EACH ROW EXECUTE FUNCTION public.notify_transaction_change();

-- ------------------------------------------------------------------------------
-- 4. Time-based reminders (called by the app when notifications load)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_notification_reminders()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  today DATE := public.manila_today();
  r RECORD;
  care_team BIGINT[] := public.role_account_ids(ARRAY['Donor Care Officer', 'Division Head']);
BEGIN
  -- Prospect follow-ups: due today, or overdue (dated the morning after it was due).
  FOR r IN
    SELECT id, prospect_name, assigned_officer, target_followup_date AS due
    FROM lead_prospects
    WHERE pipeline_status <> 'Secured Donor'
      AND COALESCE(status, 'Active') = 'Active'
      AND target_followup_date BETWEEN today - 30 AND today
  LOOP
    IF r.due = today THEN
      PERFORM public.notify(
        ARRAY[public.officer_account_id(r.assigned_officer)],
        'Follow-up due today',
        format('%s is due for a follow-up today.', r.prospect_name),
        'Donor Conversion', 'followup_due', FALSE,
        '/donor-conv/prospects/edit-prospect?id=' || r.id,
        'lead-due:' || r.id || ':' || r.due, FALSE, public.manila_morning(r.due));
    ELSE
      PERFORM public.notify(
        ARRAY[public.officer_account_id(r.assigned_officer)],
        'Follow-up overdue',
        format('%s was due for a follow-up on %s.', r.prospect_name, public.short_date(r.due)),
        'Donor Conversion', 'overdue', TRUE,
        '/donor-conv/prospects/edit-prospect?id=' || r.id,
        'lead-overdue:' || r.id || ':' || r.due, FALSE, public.manila_morning(r.due + 1));
    END IF;
  END LOOP;

  -- Donor renewal follow-ups, the same way.
  FOR r IN
    SELECT id, donor_name, assigned_officer, target_followup_date AS due
    FROM donor_profiles
    WHERE engagement_status NOT IN ('Recommitted', 'Lapsed Donor')
      AND target_followup_date BETWEEN today - 30 AND today
  LOOP
    IF r.due = today THEN
      PERFORM public.notify(
        ARRAY[public.officer_account_id(r.assigned_officer)],
        'Renewal follow-up due today',
        format('%s is due for a renewal follow-up today.', r.donor_name),
        'Donor Retention', 'followup_due', FALSE,
        '/donor-retn/donors/edit-donor?id=' || r.id,
        'donor-due:' || r.id || ':' || r.due, FALSE, public.manila_morning(r.due));
    ELSE
      PERFORM public.notify(
        ARRAY[public.officer_account_id(r.assigned_officer)],
        'Renewal follow-up overdue',
        format('%s was due for a renewal follow-up on %s.', r.donor_name, public.short_date(r.due)),
        'Donor Retention', 'overdue', TRUE,
        '/donor-retn/donors/edit-donor?id=' || r.id,
        'donor-overdue:' || r.id || ':' || r.due, FALSE, public.manila_morning(r.due + 1));
    END IF;
  END LOOP;

  -- Proposals waiting on the prospect: confirm receipt after 2 days, board approval after 7.
  FOR r IN
    SELECT pr.id, pr.dispatched_at, p.id AS prospect_id, p.prospect_name, p.assigned_officer
    FROM proposals pr
    JOIN lead_prospects p ON p.id = pr.prospect_id
    WHERE pr.status = 'Sent'
      AND p.pipeline_status = 'Proposal Sent'
      AND pr.dispatched_at <= now() - INTERVAL '2 days'
      AND pr.dispatched_at >= now() - INTERVAL '30 days'
  LOOP
    PERFORM public.notify(
      ARRAY[public.officer_account_id(r.assigned_officer)],
      'Confirm proposal receipt',
      format('Confirm that %s received the proposal.', r.prospect_name),
      'Donor Conversion', 'proposal', FALSE,
      '/donor-conv/prospects/edit-prospect?id=' || r.prospect_id,
      'proposal-confirm:' || r.id, FALSE, r.dispatched_at + INTERVAL '2 days');
    IF r.dispatched_at <= now() - INTERVAL '7 days' THEN
      PERFORM public.notify(
        ARRAY[public.officer_account_id(r.assigned_officer)],
        'Check on board approval',
        format('Follow up with %s on the proposal decision.', r.prospect_name),
        'Donor Conversion', 'proposal', FALSE,
        '/donor-conv/prospects/edit-prospect?id=' || r.prospect_id,
        'proposal-approval:' || r.id, FALSE, r.dispatched_at + INTERVAL '7 days');
    END IF;
  END LOOP;

  -- Transactions stuck in one clearance stage for 3+ days.
  FOR r IN
    SELECT t.id, t.treasury_clearance_status AS stage, t.updated_at, d.donor_name
    FROM transactions t
    JOIN donor_profiles d ON d.id = t.donor_id
    WHERE t.treasury_clearance_status <> 'Transaction Finalized'
      AND t.updated_at < now() - INTERVAL '3 days'
  LOOP
    PERFORM public.notify(
      care_team,
      'Transaction pending',
      format('The transaction for %s is still in %s.', r.donor_name, r.stage),
      'Donor Care', 'treasury', TRUE,
      '/donor-care/transactions/edit-transaction?id=' || r.id,
      'tx-stuck:' || r.id || ':' || r.stage, FALSE, r.updated_at + INTERVAL '3 days');
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_notification_reminders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_notification_reminders() TO authenticated;

COMMIT;
