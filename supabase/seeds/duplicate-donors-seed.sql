-- ==============================================================================
-- Sample duplicate donors for the Donor Care Duplicates page
-- ==============================================================================
-- Adds 11 near-copies of existing donors, each the kind of duplicate that happens
-- in practice (re-encoded with "Inc." or a title dropped, a different phone format,
-- a personal email instead of the work one). Each copy shares an email, mobile or
-- TIN with its original, so find_duplicate_donors() flags exactly 11 pairs.
--
-- NULL in a column means "same as the original"; '' for tin means none given. Safe to run again: a copy that
-- already exists (same name and creation time) is skipped. Run after
-- supabase/changes/2026-11-30-duplicate-checker.sql.
-- ==============================================================================

WITH copies (src_id, donor_name, contact, email, mobile, tin, address, created_at) AS (
  VALUES
  -- Same email, name re-encoded without the country
  (3::BIGINT, 'Lumen Solidarity Fund - Netherlands', NULL, NULL, '+31 20 555 0193', '',
   'Herengracht 182, Amsterdam', '2026-03-12 10:15+08'::TIMESTAMPTZ),
  -- Same email and mobile, "Inc." added, new address
  (4, 'Aguirre Logistics Holdings, Inc.', NULL, NULL, NULL, NULL,
   'Unit 12, Pacific Star Bldg., Makati City', '2026-04-03 14:40+08'),
  -- Title dropped, personal email, same mobile and TIN
  (5, 'Basilio Borromeo Legacy Fund', 'Rafael C. Espiritu', 'rafael.espiritu@gmail.com', NULL, NULL,
   NULL, '2026-05-21 09:05+08'),
  -- Same TIN and address, abbreviated name, different email and mobile
  (7, 'Banzon Agri-Ventures Corp.', 'Gabriel M. Gonzales', 'accounts@banzonagri.com.ph', '+63 2 8812 4410', NULL,
   NULL, '2026-02-18 11:30+08'),
  -- Same name, email typed with capitals and a trailing space, new address
  (8, 'Cabrera Pharma Group', NULL, 'Teresa.Hernandez@caritas-partner.ph ', '+63 2 8631 7720', '',
   'Cabrera Bldg., Shaw Blvd., Mandaluyong City', '2026-06-09 15:20+08'),
  -- Same mobile written as 0917..., different email
  (16, 'Escudero Telecom Corp', NULL, 'lpangilinan@escuderotelecom.ph', '0917-486-8118', '',
   NULL, '2026-07-14 10:00+08'),
  -- Same email, shorter name, middle initial on the contact
  (22, 'Inocencio Insurance', 'Rosario V. Valdez', NULL, '+63 2 8890 1122', '',
   'Inocencio Tower, Ortigas Center, Pasig City', '2026-08-01 13:45+08'),
  -- "Saint" spelled out, same mobile without spaces, different email
  (35, 'Saint Martha Chapel Community, Navotas', NULL, 'stmartha.navotas@gmail.com', '+639171498096', '',
   NULL, '2026-04-27 08:50+08'),
  -- Same email, dash instead of comma
  (44, 'St. Vincent de Paul Parish - Marikina', 'Marites L. Soriano', NULL, '+63 2 8941 3307', '',
   'J.P. Rizal St., Marikina City', '2026-09-10 16:10+08'),
  -- Title dropped, same TIN, different email and mobile
  (26, 'Estefania Enriquez Legacy Fund', NULL, 'estefania.enriquez@yahoo.com', '+63 918 222 7140', NULL,
   NULL, '2026-05-05 09:35+08'),
  -- Same email and mobile, "Corp." instead of "Corporation", TIN not yet given
  (55, 'Teodoro Insurance Corp.', NULL, NULL, NULL, '',
   'Teodoro Center, Bonifacio St., Angeles City', '2026-10-06 11:25+08')
)
INSERT INTO donor_profiles (
    donor_name, donor_type, primary_contact_person, title_designation, email_address,
    mobile_number, tax_id, delivery_address, target_campaign, engagement_status,
    donor_tenure, assigned_officer, last_contact_date, target_followup_date,
    cod_requested, created_at, updated_at)
  SELECT
    c.donor_name, s.donor_type, coalesce(c.contact, s.primary_contact_person), s.title_designation,
    coalesce(c.email, s.email_address), coalesce(c.mobile, s.mobile_number),
    CASE WHEN c.tin = '' THEN NULL ELSE coalesce(c.tin, s.tax_id) END,
    coalesce(c.address, s.delivery_address), s.target_campaign, s.engagement_status,
    s.donor_tenure, s.assigned_officer, NULL, NULL,
    s.cod_requested, c.created_at, c.created_at
  FROM copies c
  JOIN donor_profiles s ON s.id = c.src_id
  WHERE NOT EXISTS (
    SELECT 1 FROM donor_profiles e
    WHERE e.donor_name = c.donor_name AND e.created_at = c.created_at);

-- Inserting fires "New donor assigned" notices; these are sample rows, not new donors
DELETE FROM notifications n
USING donor_profiles d
WHERE n.link_url = '/donor-retn/donors/edit-donor?id=' || d.id
  AND n.title = 'New donor assigned'
  AND n.created_at > now() - INTERVAL '10 minutes'
  AND d.donor_name IN (  -- the copies above
    'Lumen Solidarity Fund - Netherlands', 'Aguirre Logistics Holdings, Inc.',
    'Basilio Borromeo Legacy Fund', 'Banzon Agri-Ventures Corp.', 'Cabrera Pharma Group',
    'Escudero Telecom Corp', 'Inocencio Insurance', 'Saint Martha Chapel Community, Navotas',
    'St. Vincent de Paul Parish - Marikina', 'Estefania Enriquez Legacy Fund',
    'Teodoro Insurance Corp.');
