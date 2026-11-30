create or replace function public.dashboard_report (p_year TEXT default null) RETURNS JSONB LANGUAGE SQL STABLE as $$
WITH months AS (
  SELECT generate_series(1, 12) AS month_number
),
monthly_revenue AS (
  SELECT
    EXTRACT(MONTH FROM transaction_date)::INTEGER AS month_number,
    COALESCE(SUM(amount_collected), 0) AS collected,
    COALESCE(SUM(amount_pledge), 0) AS targeted
  FROM transactions
  WHERE NULLIF(p_year, '') IS NULL
    OR EXTRACT(YEAR FROM transaction_date)::INTEGER = p_year::INTEGER
  GROUP BY EXTRACT(MONTH FROM transaction_date)
),
year_options AS (
  SELECT DISTINCT year
  FROM (
    SELECT EXTRACT(YEAR FROM created_at)::INTEGER AS year FROM lead_prospects
    UNION ALL
    SELECT EXTRACT(YEAR FROM created_at)::INTEGER FROM donor_profiles
    UNION ALL
    SELECT EXTRACT(YEAR FROM transaction_date)::INTEGER FROM transactions
    UNION ALL
    SELECT EXTRACT(YEAR FROM letter_date)::INTEGER FROM proposals
    UNION ALL
    SELECT EXTRACT(YEAR FROM created_at)::INTEGER FROM donor_outreach_activities
    UNION ALL
    SELECT EXTRACT(YEAR FROM issuance_date)::INTEGER FROM certificate_of_donation
  ) years
)
SELECT jsonb_build_object(
  'timestamp', TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'year', p_year,
  'targetCampaign', NULL,
  'engagementStatus', NULL,
  'yearOptions', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('key', year::TEXT, 'label', year::TEXT)
      ORDER BY year DESC
    )
    FROM year_options
  ), '[]'::JSONB),
  'targetCampaignOptions', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('key', e.enumlabel::TEXT, 'label', e.enumlabel::TEXT)
      ORDER BY e.enumsortorder
    )
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'target_campaign_enum'
  ), '[]'::JSONB),
  'engagementStatusOptions', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('key', e.enumlabel::TEXT, 'label', e.enumlabel::TEXT)
      ORDER BY e.enumsortorder
    )
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'engagement_status_enum'
  ), '[]'::JSONB),
  'report', jsonb_build_object(
    'totalCollectedRevenue', (
      SELECT COALESCE(SUM(amount_collected), 0)
      FROM transactions
      WHERE NULLIF(p_year, '') IS NULL
        OR EXTRACT(YEAR FROM transaction_date)::INTEGER = p_year::INTEGER
    ),
    'totalActiveDonors', (
      SELECT COUNT(*)
      FROM donor_profiles
      WHERE NULLIF(p_year, '') IS NULL
        OR EXTRACT(YEAR FROM created_at)::INTEGER = p_year::INTEGER
    ),
    'totalActiveProspects', (
      SELECT COUNT(*)
      FROM lead_prospects
      WHERE status::TEXT = 'Active'
        AND (
          NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM created_at)::INTEGER = p_year::INTEGER
        )
    ),
    'totalOutstandingPledges', (
      SELECT COALESCE(
        SUM(GREATEST(amount_pledge - amount_collected, 0)),
        0
      )
      FROM transactions
      WHERE NULLIF(p_year, '') IS NULL
        OR EXTRACT(YEAR FROM transaction_date)::INTEGER = p_year::INTEGER
    ),
    'revenueCollectedVSTargeted', (
      SELECT jsonb_agg(
        jsonb_build_object(
          'key', LOWER(TO_CHAR(MAKE_DATE(2000, m.month_number, 1), 'Mon')),
          'label', TO_CHAR(MAKE_DATE(2000, m.month_number, 1), 'FMMonth'),
          'values', jsonb_build_array(
            COALESCE(r.collected, 0),
            COALESCE(r.targeted, 0)
          )
        )
        ORDER BY m.month_number
      )
      FROM months m
      LEFT JOIN monthly_revenue r USING (month_number)
    ),
    'donorConversion', jsonb_build_object(
      'newProposalsDrafted', (
        SELECT jsonb_build_array(
          COUNT(*) FILTER (
            WHERE NULLIF(p_year, '') IS NULL
              OR EXTRACT(YEAR FROM pr.letter_date)::INTEGER = p_year::INTEGER
          ),
          (
            SELECT COUNT(*)
            FROM lead_prospects lp
            WHERE NULLIF(p_year, '') IS NULL
              OR EXTRACT(YEAR FROM lp.created_at)::INTEGER = p_year::INTEGER
          ),
          COALESCE(
            COUNT(*) FILTER (
              WHERE NULLIF(p_year, '') IS NULL
                OR EXTRACT(YEAR FROM pr.letter_date)::INTEGER = p_year::INTEGER
            )::NUMERIC
            / NULLIF((
              SELECT COUNT(*)
              FROM lead_prospects lp
              WHERE NULLIF(p_year, '') IS NULL
                OR EXTRACT(YEAR FROM lp.created_at)::INTEGER = p_year::INTEGER
            ), 0),
            0
          )
        )
        FROM proposals pr
        WHERE NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM pr.letter_date)::INTEGER = p_year::INTEGER
      ),
      'leadsConverted', (
        SELECT jsonb_build_array(
          COUNT(*) FILTER (
            WHERE dp.converted_from_lead_id IS NOT NULL
          ),
          (
            SELECT COUNT(*)
            FROM lead_prospects lp
            WHERE NULLIF(p_year, '') IS NULL
              OR EXTRACT(YEAR FROM lp.created_at)::INTEGER = p_year::INTEGER
          ),
          COALESCE(
            COUNT(*) FILTER (
              WHERE dp.converted_from_lead_id IS NOT NULL
            )::NUMERIC
            / NULLIF((
              SELECT COUNT(*)
              FROM lead_prospects lp
              WHERE NULLIF(p_year, '') IS NULL
                OR EXTRACT(YEAR FROM lp.created_at)::INTEGER = p_year::INTEGER
            ), 0),
            0
          )
        )
        FROM donor_profiles dp
        WHERE NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM dp.created_at)::INTEGER = p_year::INTEGER
      )
    ),
    'donorRetention', jsonb_build_object(
      'renewalsContacted', (
        SELECT jsonb_build_array(
          COUNT(DISTINCT doa.donor_id),
          (
            SELECT COUNT(*)
            FROM donor_profiles dp
            WHERE NULLIF(p_year, '') IS NULL
              OR EXTRACT(YEAR FROM dp.created_at)::INTEGER = p_year::INTEGER
          ),
          COALESCE(
            COUNT(DISTINCT doa.donor_id)::NUMERIC
            / NULLIF((
              SELECT COUNT(*)
              FROM donor_profiles dp
              WHERE NULLIF(p_year, '') IS NULL
                OR EXTRACT(YEAR FROM dp.created_at)::INTEGER = p_year::INTEGER
            ), 0),
            0
          )
        )
        FROM donor_outreach_activities doa
        WHERE NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM doa.created_at)::INTEGER = p_year::INTEGER
      ),
      'dormantDonorsReactivated', (
        SELECT jsonb_build_array(
          COUNT(DISTINCT doa.donor_id),
          (
            SELECT COUNT(*)
            FROM donor_profiles dp
            WHERE NULLIF(p_year, '') IS NULL
              OR EXTRACT(YEAR FROM dp.created_at)::INTEGER = p_year::INTEGER
          ),
          COALESCE(
            COUNT(DISTINCT doa.donor_id)::NUMERIC
            / NULLIF((
              SELECT COUNT(*)
              FROM donor_profiles dp
              WHERE NULLIF(p_year, '') IS NULL
                OR EXTRACT(YEAR FROM dp.created_at)::INTEGER = p_year::INTEGER
            ), 0),
            0
          )
        )
        FROM donor_outreach_activities doa
        WHERE doa.status::TEXT = 'Reactivated'
          AND (
            NULLIF(p_year, '') IS NULL
            OR EXTRACT(YEAR FROM doa.created_at)::INTEGER = p_year::INTEGER
          )
      )
    ),
    'donorCare', jsonb_build_object(
      'bankDepositsVerified', (
        SELECT jsonb_build_array(
          COUNT(*) FILTER (
            WHERE deposit_clearance_date IS NOT NULL
          ),
          COUNT(*),
          COALESCE(
            COUNT(*) FILTER (
              WHERE deposit_clearance_date IS NOT NULL
            )::NUMERIC / NULLIF(COUNT(*), 0),
            0
          )
        )
        FROM transactions
        WHERE NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM transaction_date)::INTEGER = p_year::INTEGER
      ),
      'receiptsDispatched', (
        SELECT jsonb_build_array(
          COUNT(*) FILTER (
            WHERE dispatch_date IS NOT NULL
          ),
          COUNT(*),
          COALESCE(
            COUNT(*) FILTER (
              WHERE dispatch_date IS NOT NULL
            )::NUMERIC / NULLIF(COUNT(*), 0),
            0
          )
        )
        FROM certificate_of_donation
        WHERE NULLIF(p_year, '') IS NULL
          OR EXTRACT(YEAR FROM issuance_date)::INTEGER = p_year::INTEGER
      )
    )
  )
);
$$;