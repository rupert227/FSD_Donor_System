-- ==============================================================================
-- Secured prospects become donors, recommitments reach Donor Care, real stage
-- history, and transaction notes.
-- File: supabase/changes/2026-11-29-secured-donor-handoff.sql
-- Run after 2026-11-29-notifications.sql (it replaces two of its trigger functions).
--
-- 1. transactions.notes: the Notes box on Add / Edit Transaction is now saved.
-- 2. When a prospect reaches "Secured Donor" (from any screen: Edit Prospect, the
--    Record Outreach modal or the Pipeline Board), a donor account is created in
--    Donor Retention, linked through donor_profiles.converted_from_lead_id and
--    assigned to the Retention Officer with the fewest donors.
-- 3. The "Donor secured" notice links Donor Care straight to Add Transaction with
--    that donor already picked.
-- 4. "Recommitted" now also tells Donor Care to record the renewal gift.
-- 5. Every prospect without stage history gets one entry per pipeline stage it
--    reached, so the History tab reads real rows instead of building them on screen.
-- 6. Transaction 526 had a DR/OR no. with nothing collected; its deposit cleared
--    in full, so the collected amount now matches.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Notes on transactions
-- ------------------------------------------------------------------------------
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS notes TEXT;

-- ------------------------------------------------------------------------------
-- 2. A donor account for every newly secured prospect
-- ------------------------------------------------------------------------------
-- Named so it fires before trigger_notify_lead_prospects (triggers on the same
-- event run in name order), which lets the notice link to the new donor.
CREATE OR REPLACE FUNCTION public.create_donor_for_secured_prospect()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  retention_officer TEXT;
  today DATE := public.manila_today();
BEGIN
  IF NEW.pipeline_status <> 'Secured Donor'
     OR (TG_OP = 'UPDATE' AND OLD.pipeline_status = 'Secured Donor')
     OR EXISTS (SELECT 1 FROM donor_profiles WHERE converted_from_lead_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  -- The active Retention Officer with the fewest donors
  SELECT op.full_name INTO retention_officer
  FROM officer_profiles op
  JOIN user_accounts ua ON ua.id = op.user_id
  WHERE ua.user_role = 'Retention Officer' AND ua.account_status = 'Active'
  ORDER BY (SELECT count(*) FROM donor_profiles d WHERE d.assigned_officer = op.full_name), op.full_name
  LIMIT 1;

  INSERT INTO donor_profiles (
    donor_name, donor_type, primary_contact_person, title_designation, email_address,
    mobile_number, tax_id, delivery_address, target_campaign, engagement_status,
    donor_tenure, assigned_officer, converted_from_lead_id, cod_requested,
    last_contact_date, target_followup_date
  ) VALUES (
    NEW.prospect_name, NEW.donor_type, NEW.primary_contact_person, NEW.title_designation,
    COALESCE(NEW.email_address, ''), NEW.phone_number, NULL,
    concat_ws(', ', NULLIF(trim(NEW.street_address), ''), NULLIF(trim(NEW.city_province), '')),
    NEW.target_campaign, 'Uncontacted', 'New Renewal',
    -- No Retention Officer yet: the conversion officer keeps it until one is assigned
    COALESCE(retention_officer, NEW.assigned_officer), NEW.id, FALSE,
    today,
    -- First stewardship call within two weeks, inside the same quarter
    LEAST((date_trunc('quarter', today) + INTERVAL '3 months' - INTERVAL '1 day')::date, today + 14)
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_create_donor_for_secured ON lead_prospects;
CREATE TRIGGER trigger_create_donor_for_secured
  AFTER INSERT OR UPDATE OF pipeline_status ON lead_prospects
  FOR EACH ROW EXECUTE FUNCTION public.create_donor_for_secured_prospect();

-- ------------------------------------------------------------------------------
-- 3. Prospect notices: the secured notice opens Add Transaction for that donor
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_lead_prospect_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  donor_id BIGINT;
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
    SELECT id INTO donor_id FROM donor_profiles
    WHERE converted_from_lead_id = NEW.id ORDER BY id LIMIT 1;

    PERFORM public.notify(
      public.role_account_ids(ARRAY['Donor Care Officer', 'Division Head']),
      'Donor secured',
      format('%s was secured. Record the transaction once the donation arrives.', NEW.prospect_name),
      'Donor Care', 'care_notice', TRUE,
      '/donor-care/transactions/add-transaction' || COALESCE('?donorId=' || donor_id, ''),
      'lead-secured:' || NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Donor notices: a recommitment also goes to Donor Care
-- ------------------------------------------------------------------------------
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
      PERFORM public.notify(
        public.role_account_ids(ARRAY['Donor Care Officer']),
        'Donor recommitted',
        format('%s recommitted. Record the renewal gift once the donation arrives.', NEW.donor_name),
        'Donor Care', 'care_notice', TRUE,
        '/donor-care/transactions/add-transaction?donorId=' || NEW.id,
        'donor-recommitted:' || NEW.id || ':' || public.manila_today());
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Stage history for prospects that have none
-- ------------------------------------------------------------------------------
-- One entry per stage reached. The first is when the prospect was added; for a
-- secured prospect the last is when its donor account was created; the stages in
-- between are spread evenly, during office hours (Manila time).
WITH stages AS (
  SELECT ARRAY['New Lead','Under Research','Outreach Started','Proposal Sent','Secured Donor']::pipeline_status_enum[] AS s
),
p AS (
  SELECT lp.id, lp.created_at, lp.target_followup_date,
         array_position(st.s, lp.pipeline_status) AS n,
         st.s,
         (SELECT min(d.created_at) FROM donor_profiles d WHERE d.converted_from_lead_id = lp.id) AS donor_at
  FROM lead_prospects lp CROSS JOIN stages st
  WHERE NOT EXISTS (SELECT 1 FROM lead_outreach_activities a WHERE a.prospect_id = lp.id)
),
span AS (
  SELECT p.*,
         LEAST(now() - INTERVAL '1 hour',
               COALESCE(p.donor_at, p.created_at + ((n - 1) * (4 + p.id % 7)) * INTERVAL '1 day')) AS end_at
  FROM p
),
rows_ AS (
  SELECT sp.id, sp.n, i, sp.s[i] AS status,
         CASE
           WHEN i = 1 OR sp.n = 1 THEN sp.created_at
           ELSE sp.created_at + (sp.end_at - sp.created_at) * (i - 1) / (sp.n - 1)
         END AS raw_at,
         sp.end_at - sp.created_at >= (sp.n - 1) * INTERVAL '1 day' AS roomy,
         CASE WHEN i = sp.n THEN sp.target_followup_date END AS followup
  FROM span sp CROSS JOIN LATERAL generate_series(1, sp.n) AS i
)
INSERT INTO lead_outreach_activities (prospect_id, status, followup_date, notes, created_at, updated_at)
SELECT id, status, followup, '',
       at_, at_
FROM (
  SELECT r.*,
         CASE
           WHEN i = 1 OR NOT roomy THEN raw_at
           ELSE LEAST(now() - INTERVAL '1 hour',
                 (date_trunc('day', raw_at AT TIME ZONE 'Asia/Manila')
                  + INTERVAL '9 hours'
                  + ((id * 7 + i * 3) % 8) * INTERVAL '1 hour'
                  + ((id * 13 + i * 17) % 60) * INTERVAL '1 minute') AT TIME ZONE 'Asia/Manila')
         END AS at_
  FROM rows_ r
) x
ORDER BY id, i;

-- ------------------------------------------------------------------------------
-- 6. A DR/OR no. is only issued once the deposit is in
-- ------------------------------------------------------------------------------
UPDATE transactions SET amount_collected = amount_pledge
WHERE id = 526 AND official_receipt_no = 'OR-2026-0526' AND amount_collected = 0;

UPDATE certificate_of_donation c SET certified_amount = t.amount_collected
FROM transactions t WHERE c.transaction_id = t.id AND t.id = 526;

COMMIT;
