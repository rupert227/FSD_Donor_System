-- ==============================================================================
-- Backfill: every prospect past "Proposal Sent" has the proposal that was sent
-- ==============================================================================
-- A prospect only reaches Proposal Sent (and then Secured Donor) by sending a
-- proposal, but the seeded prospects were given those stages without one. This
-- creates the sent proposal for each, written the way the proposal builder writes
-- it (corporate-funding template, Fr. Anton C.T. Pascual signing, the assigned
-- officer as contact), dated when the prospect's history says it was sent.
-- A prospect that only has a generated (unsent) proposal gets it marked sent.
--
-- Safe to run again: prospects that already have a sent proposal are skipped.
-- ==============================================================================

-- When each proposal went out: the first "Proposal Sent" / "Secured Donor" entry
-- in the prospect's outreach history (never in the future)
CREATE TEMP TABLE sent_at_by_prospect ON COMMIT DROP AS
SELECT lp.id AS prospect_id,
       LEAST(now(), min(a.created_at)) AS sent_at
FROM lead_prospects lp
JOIN lead_outreach_activities a
  ON a.prospect_id = lp.id AND a.status::text IN ('Proposal Sent', 'Secured Donor')
WHERE lp.pipeline_status IN ('Proposal Sent', 'Secured Donor')
GROUP BY lp.id;

-- 1. Generated-only proposals of prospects already past Proposal Sent: mark sent
UPDATE proposals p
SET status = 'Sent',
    delivery_preference = COALESCE(p.delivery_preference, 'Email PDF (Softcopy)'),
    dispatched_at = GREATEST(p.created_at, s.sent_at)
FROM sent_at_by_prospect s
WHERE p.prospect_id = s.prospect_id
  AND p.status = 'Generated'
  AND NOT EXISTS (SELECT 1 FROM proposals q WHERE q.prospect_id = p.prospect_id AND q.status = 'Sent')
  AND p.id = (SELECT max(id) FROM proposals q WHERE q.prospect_id = p.prospect_id);

-- 2. Prospects with no proposal at all: create the sent one
WITH src AS (
  SELECT lp.*, s.sent_at,
         (s.sent_at AT TIME ZONE 'Asia/Manila')::date AS letter_day,
         op.full_name AS officer_name,
         op.job_title AS officer_title,
         au.email AS officer_email,
         ua.id AS officer_account,
         -- "Dear Mr. Perfecto," with an honorific, otherwise the full name
         CASE
           WHEN lower(rtrim(split_part(btrim(lp.primary_contact_person), ' ', 1), '.'))
                IN ('mr','mrs','ms','miss','dr','atty','engr','arch','fr','rev','sr','br','hon','prof')
                AND array_length(regexp_split_to_array(btrim(lp.primary_contact_person), '\s+'), 1) > 1
           THEN 'Dear ' || initcap(rtrim(split_part(btrim(lp.primary_contact_person), ' ', 1), '.')) || '. '
                || (regexp_split_to_array(btrim(lp.primary_contact_person), '\s+'))[
                     array_length(regexp_split_to_array(btrim(lp.primary_contact_person), '\s+'), 1)] || ','
           ELSE 'Dear ' || btrim(lp.primary_contact_person) || ','
         END AS salutation
  FROM lead_prospects lp
  JOIN sent_at_by_prospect s ON s.prospect_id = lp.id
  LEFT JOIN officer_profiles op ON op.full_name = lp.assigned_officer
  LEFT JOIN user_accounts ua ON ua.id = op.user_id
  LEFT JOIN auth.users au ON au.id = ua.auth_user_id
  WHERE NOT EXISTS (SELECT 1 FROM proposals p WHERE p.prospect_id = lp.id)
)
INSERT INTO proposals (
  prospect_id, template_id, letter_date, signatory_name, signatory_title, letter_text,
  status, delivery_preference, dispatched_at, created_by, created_at, updated_at,
  email_subject, email_body)
SELECT
  src.id, 'corporate-funding', src.letter_day, 'Fr. Anton C.T. Pascual', 'Executive Director',
  concat_ws(E'\n\n',
    to_char(src.letter_day, 'FMMonth FMDD, YYYY'),
    concat_ws(E'\n',
      '**' || src.primary_contact_person || '**',
      NULLIF(btrim(src.title_designation), ''),
      src.prospect_name,
      NULLIF(concat_ws(', ', NULLIF(btrim(src.street_address), ''), NULLIF(btrim(src.city_province), '')), '')),
    src.salutation,
    'Greetings of Peace and Compassion from Caritas Manila!',
    'Caritas Manila serves as the principal social service arm of the Archdiocese of Manila, committed to empowering marginalized communities through sustainable human development and disaster response operations.',
    format('We are humbly reaching out to present a formal funding request for our core campaign initiative, **%s**.', src.target_campaign),
    format('Through your generous allocation of **%s**, Caritas Manila will mobilize sustained support for the families and communities served by this campaign.', public.peso(src.target_amount)),
    'Our mission is anchored in faith and stewardship, ensuring that every financial contribution directly restores human dignity and fosters lasting community resilience.',
    format('We warmly invite **%s** to partner with us as a lead corporate benefactor in advancing this effort.', src.prospect_name),
    format('For inquiries and coordination, please contact %s, %s, at (02) 8562-0020 or +63 917 800 2274, or via email at %s.',
           COALESCE(src.officer_name, src.assigned_officer),
           '**' || COALESCE(src.officer_title, 'Donor Conversion Officer') || '**',
           COALESCE(src.officer_email, 'fsd@caritas.mnl')),
    'Thank you for your warm solidarity and dedication to transformative social stewardship.',
    '“Whatever you did for one of the least of these brothers and sisters of mine, you did for me.” — Matthew 25:40',
    'In opus interesti,',
    E'**Fr. Anton C.T. Pascual**\nExecutive Director'),
  'Sent', 'Email PDF (Softcopy)', src.sent_at, src.officer_account,
  src.sent_at - INTERVAL '2 hours', src.sent_at,
  'Partnership proposal from Caritas Manila: ' || src.prospect_name,
  concat_ws(E'\n\n',
    src.salutation,
    'Greetings of Peace and Compassion from Caritas Manila!',
    format('Attached is our formal partnership proposal for %s, for our %s campaign. The letter (PDF) explains our request and how your support would help the communities we serve.',
           src.prospect_name, src.target_campaign),
    'Please let us know if you have any questions or would like to discuss it further. We would be glad to arrange a meeting or a call.',
    'Thank you for your warm solidarity and dedication to transformative social stewardship.',
    concat_ws(E'\n', 'In opus interesti,', COALESCE(src.officer_name, src.assigned_officer),
              COALESCE(src.officer_title, 'Donor Conversion Officer'), 'Caritas Manila'))
FROM src;
