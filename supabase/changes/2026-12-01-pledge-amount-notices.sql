-- ==============================================================================
-- Donor Care notices show the agreed amount
-- ==============================================================================
-- "Donor secured" and "Donor recommitted" now say how much was agreed, the same
-- amount the Add Transaction form pre-fills (getPledgeSuggestion):
--   secured:      the prospect's target amount
--   recommitted:  the latest renewal letter sent after the donor's last gift,
--                 otherwise the amount of their last gift
-- Replaces both functions from 2026-11-29-secured-donor-handoff.sql; nothing else
-- in them changes.
-- ==============================================================================

-- The amount a donor is expected to give next, or NULL if nothing is on record
CREATE OR REPLACE FUNCTION public.expected_gift_amount(p_donor_id BIGINT)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH last_tx AS (
    SELECT amount_pledge, created_at FROM transactions
    WHERE donor_id = p_donor_id
    ORDER BY transaction_date DESC, id DESC LIMIT 1
  ),
  renewal AS (
    SELECT renewal_amount FROM renewals r
    WHERE r.donor_id = p_donor_id AND r.renewal_amount > 0
      AND r.created_at > COALESCE((SELECT created_at FROM last_tx), '-infinity')
    ORDER BY r.created_at DESC LIMIT 1
  ),
  lead AS (
    SELECT lp.target_amount FROM donor_profiles d
    JOIN lead_prospects lp ON lp.id = d.converted_from_lead_id
    WHERE d.id = p_donor_id AND NOT EXISTS (SELECT 1 FROM last_tx) AND lp.target_amount > 0
  )
  SELECT COALESCE(
    (SELECT renewal_amount FROM renewal),
    (SELECT target_amount FROM lead),
    (SELECT NULLIF(amount_pledge, 0) FROM last_tx))
$$;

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
      CASE WHEN COALESCE(NEW.target_amount, 0) > 0
        THEN format('%s was secured for %s. Record the transaction once the donation arrives.',
                    NEW.prospect_name, public.peso(NEW.target_amount))
        ELSE format('%s was secured. Record the transaction once the donation arrives.',
                    NEW.prospect_name)
      END,
      'Donor Care', 'care_notice', TRUE,
      '/donor-care/transactions/add-transaction' || COALESCE('?donorId=' || donor_id, ''),
      'lead-secured:' || NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_donor_profile_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  link TEXT := '/donor-retn/donors/edit-donor?id=' || NEW.id;
  officer BIGINT := public.officer_account_id(NEW.assigned_officer);
  expected NUMERIC;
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

      expected := public.expected_gift_amount(NEW.id);
      PERFORM public.notify(
        public.role_account_ids(ARRAY['Donor Care Officer']),
        'Donor recommitted',
        CASE WHEN expected IS NOT NULL
          THEN format('%s recommitted %s. Record the renewal gift once the donation arrives.',
                      NEW.donor_name, public.peso(expected))
          ELSE format('%s recommitted. Record the renewal gift once the donation arrives.',
                      NEW.donor_name)
        END,
        'Donor Care', 'care_notice', TRUE,
        '/donor-care/transactions/add-transaction?donorId=' || NEW.id,
        'donor-recommitted:' || NEW.id || ':' || public.manila_today());
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
