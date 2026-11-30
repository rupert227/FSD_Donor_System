-- ==============================================================================
-- Donor Care: duplicate donor checker
-- ==============================================================================
-- No new tables. One new column on donor_profiles (dismissed_duplicate_ids) and
-- four functions:
--   find_duplicate_donors()          the scan: scores every pair of donors live
--   dismiss_duplicate_pair(a, b)     "Keep separate"
--   merge_donors(keep, discard)      "Merge": moves records, then deletes discard
--   donor_merge_history()            past merges, for the page's history list
--
-- The scan is computed on demand (337 donors = ~57k pairs, milliseconds), so no
-- "has duplicate" flag needs to be kept in sync when donors are added or edited.
--
-- Scoring (capped at 99, flagged at 60 or more):
--   same email +50 · same mobile +40 · same TIN +40
--   name: same after cleanup +35, similar (trigram >= 0.6) +25
--   similar contact person +10 · similar address +10
-- A pair must share an email, mobile or TIN to be considered at all, so two
-- different donors with similar names are never flagged.
--
-- Merge history is kept as an outreach activity on the kept donor (its notes start
-- with "Merged duplicate profile"), so it also shows in that donor's history.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

ALTER TABLE donor_profiles
  ADD COLUMN IF NOT EXISTS dismissed_duplicate_ids BIGINT[] NOT NULL DEFAULT '{}';

-- ------------------------------------------------------------------------------
-- Normalizers
-- ------------------------------------------------------------------------------

-- "Banzon Agri-Ventures Corp., Inc." -> "banzon agri ventures"
CREATE OR REPLACE FUNCTION public.normalize_donor_name(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$
  SELECT btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(lower(coalesce(t, '')), '&', ' and ', 'g'),
        '[^a-z0-9]+', ' ', 'g'),
      '\m(inc|incorporated|corp|corporation|co|ltd|limited|company|the|mr|mrs|ms|dr|fr|atty|engr|hon)\M', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

-- "+63 917 123 4567", "0917-123-4567", "9171234567" -> "09171234567"
CREATE OR REPLACE FUNCTION public.normalize_phone(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN d ~ '^63\d{10}$' THEN '0' || substr(d, 3)
    WHEN d ~ '^9\d{9}$' THEN '0' || d
    ELSE d
  END
  FROM (SELECT regexp_replace(coalesce(t, ''), '\D', '', 'g') AS d) s
$$;

-- ------------------------------------------------------------------------------
-- The scan
-- ------------------------------------------------------------------------------
-- One row per flagged pair. Profile A is the one with more transactions (ties: the
-- older profile), which the page suggests keeping.
DROP FUNCTION IF EXISTS public.find_duplicate_donors();
CREATE OR REPLACE FUNCTION public.find_duplicate_donors()
RETURNS TABLE (a_id BIGINT, b_id BIGINT, score INT, reasons TEXT[], differs TEXT[])
LANGUAGE sql STABLE SET search_path = public, extensions
AS $$
  WITH d AS (
    SELECT p.id, p.dismissed_duplicate_ids AS dismissed, p.created_at,
           p.donor_name AS raw_name,
           lower(btrim(p.primary_contact_person)) AS contact,
           public.normalize_donor_name(p.donor_name) AS name,
           public.normalize_donor_name(p.primary_contact_person) AS n_contact,
           lower(btrim(p.email_address)) AS email,
           public.normalize_phone(p.mobile_number) AS phone,
           nullif(regexp_replace(coalesce(p.tax_id, ''), '\D', '', 'g'), '') AS tin,
           lower(btrim(p.delivery_address)) AS address,
           (SELECT count(*) FROM transactions t WHERE t.donor_id = p.id) AS tx
    FROM donor_profiles p
  ),
  pairs AS (
    SELECT x.id AS x_id, y.id AS y_id, x.tx AS x_tx, y.tx AS y_tx,
           x.created_at AS x_created, y.created_at AS y_created,
      (x.email <> '' AND x.email = y.email) AS same_email,
      (x.phone <> '' AND x.phone = y.phone) AS same_phone,
      coalesce(x.tin = y.tin, FALSE) AS same_tin,
      (x.name = y.name) AS same_name,
      similarity(x.name, y.name) AS name_sim,
      similarity(x.n_contact, y.n_contact) AS contact_sim,
      similarity(x.address, y.address) AS address_sim,
      x.raw_name <> y.raw_name AS d_org,
      x.contact <> y.contact AS d_contact,
      x.email <> y.email AS d_email,
      x.phone <> y.phone AS d_mobile,
      x.address <> y.address AS d_address,
      x.tin IS DISTINCT FROM y.tin AS d_tin
    FROM d x
    JOIN d y
      ON x.id < y.id
     AND NOT (y.id = ANY(x.dismissed) OR x.id = ANY(y.dismissed))
     -- Only pairs that share an email, mobile or TIN are considered
     AND ((x.email <> '' AND x.email = y.email)
       OR (x.phone <> '' AND x.phone = y.phone)
       OR x.tin = y.tin)
  ),
  scored AS (
    SELECT p.x_id, p.y_id, p.x_tx, p.y_tx, p.x_created, p.y_created,
      LEAST(99,
          CASE WHEN p.same_email THEN 50 ELSE 0 END
        + CASE WHEN p.same_phone THEN 40 ELSE 0 END
        + CASE WHEN p.same_tin THEN 40 ELSE 0 END
        + CASE WHEN p.same_name THEN 35 WHEN p.name_sim >= 0.6 THEN 25 ELSE 0 END
        + CASE WHEN p.contact_sim >= 0.7 THEN 10 ELSE 0 END
        + CASE WHEN p.address_sim >= 0.5 THEN 10 ELSE 0 END)::INT AS score,
      array_remove(ARRAY[
        CASE WHEN p.same_name THEN 'Same name' WHEN p.name_sim >= 0.6 THEN 'Similar name' END,
        CASE WHEN p.same_email THEN 'Same email' END,
        CASE WHEN p.same_phone THEN 'Same mobile' END,
        CASE WHEN p.same_tin THEN 'Same TIN' END
      ], NULL) AS reasons,
      array_remove(ARRAY[
        CASE WHEN p.d_org THEN 'org' END,
        CASE WHEN p.d_contact THEN 'contact' END,
        CASE WHEN p.d_email THEN 'email' END,
        CASE WHEN p.d_mobile THEN 'mobile' END,
        CASE WHEN p.d_address THEN 'address' END,
        CASE WHEN p.d_tin THEN 'tin' END
      ], NULL) AS differs
    FROM pairs p
  )
  SELECT
    CASE WHEN keep_x THEN x_id ELSE y_id END,
    CASE WHEN keep_x THEN y_id ELSE x_id END,
    score, reasons, differs
  FROM (
    SELECT s.*, (s.x_tx > s.y_tx OR (s.x_tx = s.y_tx AND s.x_created <= s.y_created)) AS keep_x
    FROM scored s
    WHERE s.score >= 60
  ) f
  ORDER BY score DESC, 1
$$;

GRANT EXECUTE ON FUNCTION public.find_duplicate_donors() TO authenticated;

-- ------------------------------------------------------------------------------
-- Shared guard: only Donor Care Officers and the System Administrator resolve pairs
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_can_resolve_duplicates()
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF coalesce(public.jwt_user_role(), '') NOT IN ('Donor Care Officer', 'System Administrator') THEN
    RAISE EXCEPTION 'Only Donor Care Officers and the System Administrator can resolve duplicates.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- ------------------------------------------------------------------------------
-- Keep separate
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dismiss_duplicate_pair(p_a BIGINT, p_b BIGINT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_can_resolve_duplicates();
  IF p_a = p_b THEN
    RAISE EXCEPTION 'A donor cannot be paired with itself.';
  END IF;

  UPDATE donor_profiles
     SET dismissed_duplicate_ids = array_append(dismissed_duplicate_ids,
           CASE WHEN id = p_a THEN p_b ELSE p_a END)
   WHERE id IN (p_a, p_b)
     AND NOT (CASE WHEN id = p_a THEN p_b ELSE p_a END) = ANY(dismissed_duplicate_ids);
END;
$$;

-- ------------------------------------------------------------------------------
-- Merge: everything in one transaction, so a failure leaves nothing half-moved
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.merge_donors(p_keep BIGINT, p_discard BIGINT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  k donor_profiles%ROWTYPE;
  x donor_profiles%ROWTYPE;
  moved INT;
  actor_name TEXT;
BEGIN
  PERFORM public.assert_can_resolve_duplicates();
  IF p_keep = p_discard THEN
    RAISE EXCEPTION 'Choose two different profiles to merge.';
  END IF;

  SELECT * INTO k FROM donor_profiles WHERE id = p_keep FOR UPDATE;
  SELECT * INTO x FROM donor_profiles WHERE id = p_discard FOR UPDATE;
  IF k.id IS NULL OR x.id IS NULL THEN
    RAISE EXCEPTION 'One of these profiles no longer exists. Reload the page.';
  END IF;
  -- Two different prospects cannot both stay linked to one donor
  IF k.converted_from_lead_id IS NOT NULL AND x.converted_from_lead_id IS NOT NULL
     AND k.converted_from_lead_id <> x.converted_from_lead_id THEN
    RAISE EXCEPTION 'Both profiles came from different prospects, so they cannot be merged.';
  END IF;

  -- 1. Move every record that points at the discarded donor
  UPDATE transactions SET donor_id = p_keep WHERE donor_id = p_discard;
  GET DIAGNOSTICS moved = ROW_COUNT;
  UPDATE renewals SET donor_id = p_keep WHERE donor_id = p_discard;
  UPDATE certificate_of_donation SET donor_id = p_keep WHERE donor_id = p_discard;
  UPDATE donor_outreach_activities SET donor_id = p_keep WHERE donor_id = p_discard;

  -- 2. Keep the kept profile's details; only fill its blanks. Carry over the
  --    prospect link (so the handoff trigger does not recreate a donor) and the
  --    "keep separate" list.
  UPDATE donor_profiles SET
    tax_id = coalesce(nullif(btrim(k.tax_id), ''), x.tax_id),
    title_designation = coalesce(nullif(btrim(k.title_designation), ''), x.title_designation),
    converted_from_lead_id = coalesce(k.converted_from_lead_id, x.converted_from_lead_id),
    last_contact_date = GREATEST(k.last_contact_date, x.last_contact_date),
    cod_requested = coalesce(k.cod_requested, FALSE) OR coalesce(x.cod_requested, FALSE),
    dismissed_duplicate_ids = ARRAY(
      SELECT unnest(k.dismissed_duplicate_ids || x.dismissed_duplicate_ids)
      EXCEPT SELECT unnest(ARRAY[p_keep, p_discard]))
  WHERE id = p_keep;

  -- Other donors that dismissed the discarded profile now dismiss the kept one
  UPDATE donor_profiles
     SET dismissed_duplicate_ids = array_remove(array_replace(dismissed_duplicate_ids, p_discard, p_keep), id)
   WHERE p_discard = ANY(dismissed_duplicate_ids) AND id <> p_keep;

  -- Old notifications pointing at the discarded profile now open the kept one
  UPDATE notifications SET link_url = '/donor-retn/donors/edit-donor?id=' || p_keep
   WHERE link_url = '/donor-retn/donors/edit-donor?id=' || p_discard;

  -- 3. Record the merge (and the details that would otherwise be lost)
  SELECT op.full_name INTO actor_name
    FROM officer_profiles op WHERE op.user_id = public.current_account_id();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (p_keep, k.engagement_status,
    format('Merged duplicate profile "%s" (#%s) into this profile. Moved %s transaction%s. '
           || 'Previous details: %s, %s, %s, TIN %s.',
           x.donor_name, x.id, moved, CASE WHEN moved = 1 THEN '' ELSE 's' END,
           x.email_address, x.mobile_number, x.delivery_address,
           coalesce(nullif(btrim(x.tax_id), ''), 'none')),
    coalesce(actor_name, 'System Admin'), public.current_account_id());

  -- 4. Remove the duplicate
  DELETE FROM donor_profiles WHERE id = p_discard;

  -- 5. Tell the officer who owns the donor
  PERFORM public.notify(
    ARRAY[public.officer_account_id(k.assigned_officer)],
    'Donor profiles merged',
    format('A duplicate profile of %s was merged into it.', k.donor_name),
    'Donor Care', 'care_notice', FALSE,
    '/donor-retn/donors/edit-donor?id=' || p_keep);

  RETURN moved;
END;
$$;

-- ------------------------------------------------------------------------------
-- Merge history (read from the outreach activities written above)
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.donor_merge_history();
CREATE OR REPLACE FUNCTION public.donor_merge_history()
RETURNS TABLE (id BIGINT, merged_at TIMESTAMPTZ, keep_id BIGINT, keep_name TEXT, notes TEXT, author TEXT)
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT a.id, a.created_at, a.donor_id, d.donor_name::TEXT, a.notes, a.author_officer::TEXT
  FROM donor_outreach_activities a
  JOIN donor_profiles d ON d.id = a.donor_id
  WHERE a.notes LIKE 'Merged duplicate profile %'
  ORDER BY a.created_at DESC
$$;

REVOKE EXECUTE ON FUNCTION public.assert_can_resolve_duplicates() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.dismiss_duplicate_pair(BIGINT, BIGINT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.merge_donors(BIGINT, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assert_can_resolve_duplicates() TO authenticated;
GRANT EXECUTE ON FUNCTION public.dismiss_duplicate_pair(BIGINT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_donors(BIGINT, BIGINT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.donor_merge_history() TO authenticated;
