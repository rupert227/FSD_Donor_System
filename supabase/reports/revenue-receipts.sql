CREATE OR REPLACE FUNCTION public.revenue_receipts(
  p_page INTEGER DEFAULT 1,
  p_year TEXT DEFAULT NULL,
  p_month TEXT DEFAULT NULL,
  p_name_order TEXT DEFAULT NULL,
  p_price_order TEXT DEFAULT NULL,
  p_date_order TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE SQL
STABLE
AS $$
WITH filtered AS (
  SELECT
    t.id AS receipt_id,
    t.official_receipt_no,
    dp.donor_name AS name,
    t.created_at,
    t.transaction_date,
    t.amount_collected,
    t.amount_pledge,
    GREATEST(t.amount_pledge - t.amount_collected, 0) AS uncollected,
    CASE WHEN t.amount_pledge > 0
      THEN LEAST(t.amount_collected / t.amount_pledge, 1)
      ELSE 0
    END AS collection_ratio
  FROM transactions t
  JOIN donor_profiles dp ON dp.id = t.donor_id
  WHERE (NULLIF(p_year, '') IS NULL OR EXTRACT(YEAR FROM t.transaction_date)::INTEGER = p_year::INTEGER)
    AND (NULLIF(p_month, '') IS NULL OR LOWER(TO_CHAR(t.transaction_date, 'Mon')) = LOWER(p_month) OR LOWER(TO_CHAR(t.transaction_date, 'FMMonth')) = LOWER(p_month))
    AND (NULLIF(p_status, '') IS NULL OR (p_status = 'completed' AND t.amount_collected >= t.amount_pledge) OR (p_status = 'uncompleted' AND t.amount_collected < t.amount_pledge))
),
sorted AS (
  SELECT *,
    ROW_NUMBER() OVER (
      ORDER BY
        CASE WHEN p_name_order = 'a-z' THEN LOWER(name) END ASC,
        CASE WHEN p_name_order = 'z-a' THEN LOWER(name) END DESC,
        CASE WHEN p_price_order = 'targeted-low-to-high' THEN amount_pledge END ASC,
        CASE WHEN p_price_order = 'targeted-high-to-low' THEN amount_pledge END DESC,
        CASE WHEN p_price_order = 'collected-low-to-high' THEN amount_collected END ASC,
        CASE WHEN p_price_order = 'collected-high-to-low' THEN amount_collected END DESC,
        CASE WHEN p_price_order = 'uncollected-low-to-high' THEN uncollected END ASC,
        CASE WHEN p_price_order = 'uncollected-high-to-low' THEN uncollected END DESC,
        CASE WHEN p_price_order = 'ratio-low-to-high' THEN collection_ratio END ASC,
        CASE WHEN p_price_order = 'ratio-high-to-low' THEN collection_ratio END DESC,
        CASE WHEN p_date_order = 'old-to-new' THEN transaction_date END ASC,
        CASE WHEN p_date_order = 'new-to-old' THEN transaction_date END DESC,
        transaction_date DESC,
        receipt_id DESC
    ) AS row_num
  FROM filtered
),
year_options AS (
  SELECT DISTINCT EXTRACT(YEAR FROM transaction_date)::INTEGER AS year
  FROM transactions
)
SELECT jsonb_build_object(
  'timestamp', TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'page', GREATEST(COALESCE(p_page, 1), 1),
  'year', p_year,
  'month', p_month,
  'nameOrder', p_name_order,
  'priceOrder', p_price_order,
  'dateOrder', p_date_order,
  'status', p_status,
  'yearOptions', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('key', year::TEXT, 'label', year::TEXT)
      ORDER BY year DESC
    )
    FROM year_options
  ), '[]'::JSONB),
  'monthOptions', '[
    {"key":"jan","label":"January"},
    {"key":"feb","label":"February"},
    {"key":"mar","label":"March"},
    {"key":"apr","label":"April"},
    {"key":"may","label":"May"},
    {"key":"jun","label":"June"},
    {"key":"jul","label":"July"},
    {"key":"aug","label":"August"},
    {"key":"sep","label":"September"},
    {"key":"oct","label":"October"},
    {"key":"nov","label":"November"},
    {"key":"dec","label":"December"}
  ]'::JSONB,
  'nameOrderOptions', '[
    {"key":"a-z","label":"A to Z"},
    {"key":"z-a","label":"Z to A"}
  ]'::JSONB,
  'priceOrderOptions', '[
    {"key":"targeted-low-to-high","label":"Targeted: Low to High"},
    {"key":"targeted-high-to-low","label":"Targeted: High to Low"},
    {"key":"collected-low-to-high","label":"Collected: Low to High"},
    {"key":"collected-high-to-low","label":"Collected: High to Low"},
    {"key":"uncollected-low-to-high","label":"Uncollected: Low to High"},
    {"key":"uncollected-high-to-low","label":"Uncollected: High to Low"},
    {"key":"ratio-low-to-high","label":"Ratio: Low to High"},
    {"key":"ratio-high-to-low","label":"Ratio: High to Low"}
  ]'::JSONB,
  'dateOrderOptions', '[
    {"key":"old-to-new","label":"Oldest to Newest"},
    {"key":"new-to-old","label":"Newest to Oldest"}
  ]'::JSONB,
  'statusOptions', '[
    {"key":"completed","label":"Completed"},
    {"key":"uncompleted","label":"Uncompleted"}
  ]'::JSONB,
  'totalEntries', (SELECT COUNT(*) FROM filtered),
  'receipts', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'name', name,
        'timestamp', TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'amount', jsonb_build_array(amount_collected, amount_pledge, collection_ratio)
      )
      ORDER BY row_num
    )
    FROM sorted
    WHERE row_num > (GREATEST(COALESCE(p_page, 1), 1) - 1) * 10
      AND row_num <= GREATEST(COALESCE(p_page, 1), 1) * 10
  ), '[]'::JSONB)
);
$$;
