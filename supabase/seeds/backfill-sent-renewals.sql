-- ==============================================================================
-- Backfill: donors have the renewal letters their history says were sent
-- ==============================================================================
-- Same idea as backfill-sent-proposals.sql, for Donor Retention:
--   1. Past cycles: every gift after a donor's first one is a renewal gift, so a
--      renewal letter went out before it (21 days before, for that gift's amount
--      and campaign).
--   2. Current cycle: a donor marked Renewal Started, Recommitted or Lapsed (after
--      a renewal attempt) was sent a letter when that stage began, for the amount
--      of their last gift. A generated letter of such a donor is marked sent.
-- Written the way the renewal builder writes it (standard-renewal template,
-- Fr. Anton C.T. Pascual signing, the assigned officer as contact), sent by email.
-- Safe to run again: cycles that already have a letter are skipped.
-- ==============================================================================

CREATE TEMP TABLE renewal_backfill ON COMMIT DROP AS
WITH ordered_tx AS (
  SELECT t.*, row_number() OVER (PARTITION BY t.donor_id ORDER BY t.transaction_date, t.id) AS n
  FROM transactions t
),
last_tx AS (
  SELECT DISTINCT ON (donor_id) donor_id, transaction_date, amount_pledge, created_at
  FROM transactions ORDER BY donor_id, transaction_date DESC, id DESC
),
-- 1. One letter per renewal gift
past AS (
  SELECT o.donor_id,
         ((o.transaction_date - 21)::timestamp + TIME '10:00') AT TIME ZONE 'Asia/Manila' AS sent_at,
         o.amount_pledge AS amount,
         o.campaign_name::text AS campaign
  FROM ordered_tx o
  WHERE o.n > 1 AND o.amount_pledge > 0
    AND NOT EXISTS (
      SELECT 1 FROM renewals r WHERE r.donor_id = o.donor_id
        AND r.letter_date BETWEEN o.transaction_date - 60 AND o.transaction_date)
),
-- 2. The current cycle of donors whose renewal has started
cur AS (
  SELECT d.id AS donor_id,
         LEAST(now(), COALESCE(
           (SELECT min(a.created_at) FROM donor_outreach_activities a
             WHERE a.donor_id = d.id AND a.status::text IN ('Renewal Started', 'Recommitted', 'Lapsed Donor')
               AND a.created_at > COALESCE(lt.created_at, '-infinity')),
           (d.last_contact_date::timestamp + TIME '10:00') AT TIME ZONE 'Asia/Manila',
           d.updated_at)) AS sent_at,
         COALESCE(NULLIF(lt.amount_pledge, 0),
                  (SELECT lp.target_amount FROM lead_prospects lp WHERE lp.id = d.converted_from_lead_id)) AS amount,
         d.target_campaign::text AS campaign
  FROM donor_profiles d
  LEFT JOIN last_tx lt ON lt.donor_id = d.id
  WHERE (d.engagement_status IN ('Renewal Started', 'Recommitted')
         OR (d.engagement_status = 'Lapsed Donor' AND EXISTS (
               SELECT 1 FROM donor_outreach_activities a
               WHERE a.donor_id = d.id AND a.status::text = 'Renewal Started')))
    AND NOT EXISTS (
      SELECT 1 FROM renewals r WHERE r.donor_id = d.id
        AND r.created_at > COALESCE(lt.created_at, '-infinity'))
)
SELECT * FROM past
UNION ALL
SELECT * FROM cur WHERE amount > 0;

-- Generated letters of donors already past Renewal Started: mark sent
UPDATE renewals r
SET status = 'Sent',
    delivery_preference = COALESCE(r.delivery_preference, 'Email PDF (Softcopy)'),
    dispatched_at = GREATEST(r.created_at, LEAST(now(), d.updated_at))
FROM donor_profiles d
WHERE d.id = r.donor_id AND r.status = 'Generated'
  AND d.engagement_status IN ('Renewal Started', 'Recommitted', 'Lapsed Donor');

INSERT INTO renewals (
  donor_id, template_id, letter_date, signatory_name, signatory_title, letter_text,
  renewal_amount, status, delivery_preference, dispatched_at, created_by,
  created_at, updated_at, email_subject, email_body)
SELECT
  d.id, 'standard-renewal', (b.sent_at AT TIME ZONE 'Asia/Manila')::date,
  'Fr. Anton C.T. Pascual', 'Executive Director',
  concat_ws(E'\n\n',
    to_char((b.sent_at AT TIME ZONE 'Asia/Manila')::date, 'FMMonth FMDD, YYYY'),
    concat_ws(E'\n',
      '**' || d.primary_contact_person || '**',
      NULLIF(btrim(d.title_designation), ''),
      d.donor_name,
      NULLIF(btrim(d.delivery_address), '')),
    s.salutation,
    'Greetings of Peace and Compassion from Caritas Manila!',
    format('On behalf of the communities we serve, thank you for your generous support of **%s**. Because of partners like **%s**, families in need continue to receive relief, care and hope.', b.campaign, d.donor_name),
    format('As we plan the year ahead, we warmly invite you to renew your support. A gift of **%s** would help us sustain **%s** and reach even more families in need.', public.peso(b.amount), b.campaign),
    format('For questions or to confirm your renewal, please contact %s, **%s**, at (02) 8562-0020 or +63 917 800 2274, or via email at %s.',
           COALESCE(op.full_name, d.assigned_officer),
           COALESCE(op.job_title, 'Donor Retention Officer'),
           COALESCE(au.email, 'fsd@caritas.mnl')),
    'Thank you for walking with us in serving the least among us.',
    '“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40',
    'In opus interesti,',
    E'**Fr. Anton C.T. Pascual**\nExecutive Director'),
  b.amount, 'Sent', 'Email PDF (Softcopy)', b.sent_at, ua.id,
  b.sent_at - INTERVAL '2 hours', b.sent_at,
  'Renewal of your support for Caritas Manila: ' || d.donor_name,
  concat_ws(E'\n\n',
    s.salutation,
    'Greetings of Peace and Compassion from Caritas Manila!',
    format('Attached is our renewal letter for %s. The letter (PDF) invites you to continue your support for our %s campaign and shows how your gift helps the communities we serve.', d.donor_name, b.campaign),
    'Please let us know if you have any questions or would like to talk about it. We would be glad to arrange a meeting or a call.',
    'Thank you for your warm solidarity and dedication to transformative social stewardship.',
    concat_ws(E'\n', 'In opus interesti,', COALESCE(op.full_name, d.assigned_officer),
              COALESCE(op.job_title, 'Donor Retention Officer'), 'Caritas Manila'))
FROM renewal_backfill b
JOIN donor_profiles d ON d.id = b.donor_id
LEFT JOIN officer_profiles op ON op.full_name = d.assigned_officer
LEFT JOIN user_accounts ua ON ua.id = op.user_id
LEFT JOIN auth.users au ON au.id = ua.auth_user_id
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN lower(rtrim(split_part(btrim(d.primary_contact_person), ' ', 1), '.'))
         IN ('mr','mrs','ms','miss','dr','atty','engr','arch','fr','rev','sr','br','hon','prof')
         AND array_length(regexp_split_to_array(btrim(d.primary_contact_person), '\s+'), 1) > 1
    THEN 'Dear ' || initcap(rtrim(split_part(btrim(d.primary_contact_person), ' ', 1), '.')) || '. '
         || (regexp_split_to_array(btrim(d.primary_contact_person), '\s+'))[
              array_length(regexp_split_to_array(btrim(d.primary_contact_person), '\s+'), 1)] || ','
    ELSE 'Dear ' || btrim(d.primary_contact_person) || ','
  END AS salutation
) s;
