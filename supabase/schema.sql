-- ==============================================================================
-- FSD Donor System - Supabase Schema Migration
-- Based on docs/01-schema.md
-- Caritas Manila - Fundraising and Stewardship Division
-- ==============================================================================

-- 0. Enable UUID and utility extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ==============================================================================
-- 1. ENUM TYPE DEFINITIONS
-- ==============================================================================

-- Calendar Month
DO $$ BEGIN
  CREATE TYPE month_enum AS ENUM ('JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Record Status
DO $$ BEGIN
  CREATE TYPE record_status_enum AS ENUM ('Active', 'Inactive', 'Archived');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Donor Type
DO $$ BEGIN
  CREATE TYPE donor_type_enum AS ENUM ('Individual', 'Corporate', 'Community', 'International');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Lead Source Origin
DO $$ BEGIN
  CREATE TYPE lead_source_origin_enum AS ENUM ('Referral', 'Research', 'Booths', 'Direct Call', 'Walk-in');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Target Campaign / Program
DO $$ BEGIN
  CREATE TYPE target_campaign_enum AS ENUM (
    'Youth Servant Leadership',
    'Health and Disaster Relief',
    'In-Kind Social Enterprise',
    'At-Risk Restorative Justice',
    'Institute for Stewardship'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Pipeline Status (Prospect Conversion)
DO $$ BEGIN
  CREATE TYPE pipeline_status_enum AS ENUM (
    'New Lead',
    'Under Research',
    'Outreach Started',
    'Proposal Sent',
    'Secured Donor'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Engagement Status (Donor Retention)
DO $$ BEGIN
  CREATE TYPE engagement_status_enum AS ENUM (
    'Uncontacted',
    'Followed-up',
    'Renewal Started',
    'Recommitted',
    'Lapsed Donor'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Donor Tenure Loyalty
DO $$ BEGIN
  CREATE TYPE donor_tenure_enum AS ENUM (
    '3+ Years Loyal',
    '2 Years Retained',
    '1 Year Retained',
    'New Renewal'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Source of Funds
DO $$ BEGIN
  CREATE TYPE source_of_funds_enum AS ENUM (
    'Corporate Partners',
    'Direct (Individual)',
    'Church Institutions',
    'Community/Association',
    'Social Enterprise'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Payment Method
DO $$ BEGIN
  CREATE TYPE payment_method_enum AS ENUM (
    'Bank Transfer',
    'Check Payment',
    'Cash'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Treasury Clearance Workflow Status
DO $$ BEGIN
  CREATE TYPE treasury_clearance_status_enum AS ENUM (
    'Receipt Verification',
    'Certificate Creation',
    'Dispatch Preparation',
    'Transaction Finalized'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Document Delivery Preference
DO $$ BEGIN
  CREATE TYPE delivery_preference_enum AS ENUM (
    'Email PDF (Softcopy)',
    'Postal Mail',
    'Hand Delivered'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- System User Roles
DO $$ BEGIN
  CREATE TYPE user_role_enum AS ENUM (
    'Conversion Officer',
    'Retention Officer',
    'Donor Care Officer',
    'Division Head',
    'System Administrator'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- User Account Status
DO $$ BEGIN
  CREATE TYPE account_status_enum AS ENUM ('Active', 'Suspended');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Proposal Letter Status
DO $$ BEGIN
  CREATE TYPE proposal_status_enum AS ENUM ('Generated', 'Sent');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- Renewal Letter Status
DO $$ BEGIN
  CREATE TYPE renewal_status_enum AS ENUM ('Generated', 'Sent');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ==============================================================================
-- 2. HELPER FUNCTIONS
-- ==============================================================================

-- Trigger function for updating updated_at timestamp automatically
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ==============================================================================
-- 3. TABLES DEFINITIONS
-- ==============================================================================

-- 3.1 lead_prospects (Pipeline conversion steps prior to commitment)
CREATE TABLE IF NOT EXISTS lead_prospects (
  id BIGSERIAL PRIMARY KEY,
  month month_enum,
  status record_status_enum DEFAULT 'Active',
  prospect_name VARCHAR(100) NOT NULL,
  donor_type donor_type_enum NOT NULL,
  lead_source_origin lead_source_origin_enum NOT NULL,
  primary_contact_person VARCHAR(100) NOT NULL,
  title_designation VARCHAR(100),
  email_address VARCHAR(150),
  phone_number VARCHAR(50) NOT NULL,
  street_address VARCHAR(255),
  city_province VARCHAR(100),
  target_campaign target_campaign_enum NOT NULL,
  target_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  pipeline_status pipeline_status_enum NOT NULL DEFAULT 'New Lead',
  probability_score INTEGER NOT NULL DEFAULT 20 CHECK (probability_score >= 0 AND probability_score <= 100),
  assigned_officer VARCHAR(100) NOT NULL,
  target_followup_date DATE,
  next_step_action_plan TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.2 donor_profiles (Active donor records, loyalty metrics, contact details)
CREATE TABLE IF NOT EXISTS donor_profiles (
  id BIGSERIAL PRIMARY KEY,
  donor_name VARCHAR(150) NOT NULL,
  donor_type donor_type_enum NOT NULL,
  primary_contact_person VARCHAR(100) NOT NULL,
  title_designation VARCHAR(100),
  email_address VARCHAR(150) NOT NULL,
  mobile_number VARCHAR(50) NOT NULL,
  tax_id VARCHAR(50),
  delivery_address TEXT NOT NULL,
  target_campaign target_campaign_enum NOT NULL,
  engagement_status engagement_status_enum NOT NULL DEFAULT 'Uncontacted',
  donor_tenure donor_tenure_enum NOT NULL DEFAULT 'New Renewal',
  assigned_officer VARCHAR(100) NOT NULL,
  converted_from_lead_id BIGINT REFERENCES lead_prospects(id) ON DELETE SET NULL,
  cod_requested BOOLEAN NOT NULL DEFAULT FALSE,
  last_contact_date DATE,
  target_followup_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.2a donor_profiles_archive (Donor Care merge snapshots and recovery metadata)
CREATE TABLE IF NOT EXISTS donor_profiles_archive (
  id BIGSERIAL PRIMARY KEY,
  original_donor_id BIGINT NOT NULL,
  donor_name TEXT NOT NULL,
  merged_into_id BIGINT NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  snapshot JSONB NOT NULL,
  can_restore BOOLEAN NOT NULL DEFAULT FALSE,
  restored_at TIMESTAMPTZ,
  restored_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_donor_profiles_archive_original_donor
  ON donor_profiles_archive(original_donor_id);

-- 3.3 transactions (Remittance ledgers, deposit records, clearance workflows)
CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES donor_profiles(id) ON DELETE RESTRICT,
  source_of_funds source_of_funds_enum NOT NULL,
  campaign_name target_campaign_enum NOT NULL,
  amount_pledge DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  amount_collected DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  transaction_date DATE NOT NULL,
  payment_method payment_method_enum NOT NULL,
  deposit_bank VARCHAR(100) NOT NULL,
  bank_reference_no VARCHAR(100) NOT NULL,
  official_receipt_no VARCHAR(50) UNIQUE NOT NULL,
  tax_certificate_no VARCHAR(50),
  cod_requested BOOLEAN NOT NULL DEFAULT FALSE,
  treasury_clearance_status treasury_clearance_status_enum NOT NULL DEFAULT 'Receipt Verification',
  deposit_clearance_date DATE,
  fulfillment_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.4 certificate_of_donation (Certified tax deduction documents)
CREATE TABLE IF NOT EXISTS certificate_of_donation (
  id BIGSERIAL PRIMARY KEY,
  certificate_no VARCHAR(50) UNIQUE NOT NULL,
  transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  donor_id BIGINT NOT NULL REFERENCES donor_profiles(id) ON DELETE RESTRICT,
  certified_amount DECIMAL(14,2) NOT NULL,
  issuance_date DATE NOT NULL,
  delivery_preference delivery_preference_enum NOT NULL DEFAULT 'Email PDF (Softcopy)',
  dispatch_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.5 user_accounts (Division access, authentication credentials, permissions)
CREATE TABLE IF NOT EXISTS user_accounts (
  id BIGSERIAL PRIMARY KEY,
  email_address VARCHAR(150) UNIQUE NOT NULL,
  -- Supabase Auth keeps the real password. This column is unused and can be dropped later.
  password_hash VARCHAR(255),
  -- The Supabase Auth user this account belongs to.
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  user_role user_role_enum NOT NULL,
  account_status account_status_enum NOT NULL DEFAULT 'Active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.6 proposals (Generated proposal letters, final text and dispatch details)
CREATE TABLE IF NOT EXISTS proposals (
  id BIGSERIAL PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES lead_prospects(id) ON DELETE RESTRICT,
  template_id VARCHAR(50) NOT NULL,
  letter_date DATE NOT NULL,
  signatory_name VARCHAR(100) NOT NULL,
  signatory_title VARCHAR(100),
  letter_text TEXT NOT NULL,
  status proposal_status_enum NOT NULL DEFAULT 'Generated',
  delivery_preference delivery_preference_enum,
  dispatched_at TIMESTAMPTZ,
  -- The email sent with the PDF (empty for Postal Mail and Hand Delivered).
  email_subject VARCHAR(200),
  email_body TEXT,
  created_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  file_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.6b renewals (Generated renewal letters for donors, final text and dispatch details)
CREATE TABLE IF NOT EXISTS renewals (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES donor_profiles(id) ON DELETE RESTRICT,
  template_id VARCHAR(50) NOT NULL,
  letter_date DATE NOT NULL,
  signatory_name VARCHAR(100) NOT NULL,
  signatory_title VARCHAR(100),
  letter_text TEXT NOT NULL,
  -- The amount shown in the letter (starts as the donor's latest pledge; the officer may edit it).
  renewal_amount DECIMAL(14,2),
  status renewal_status_enum NOT NULL DEFAULT 'Generated',
  delivery_preference delivery_preference_enum,
  dispatched_at TIMESTAMPTZ,
  email_subject VARCHAR(200),
  email_body TEXT,
  created_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  file_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.7 officer_profiles (Staff details used in letters; separate from sign-in credentials)
CREATE TABLE IF NOT EXISTS officer_profiles (
  id BIGSERIAL PRIMARY KEY,
  -- NULL for a person with no sign-in account (for example a signatory).
  user_id BIGINT UNIQUE REFERENCES user_accounts(id) ON DELETE CASCADE,
  full_name VARCHAR(100) NOT NULL,
  job_title VARCHAR(100),
  phone_number VARCHAR(50),
  -- true = appears in the letter Signatory dropdown.
  is_signatory BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Link prospects to the assigned officer's profile. Added with ALTER because
-- lead_prospects is defined before officer_profiles. The older free-text
-- assigned_officer column stays until every page reads this link.
ALTER TABLE lead_prospects
  ADD COLUMN IF NOT EXISTS assigned_officer_id BIGINT
  REFERENCES officer_profiles(id) ON DELETE SET NULL;

-- 3.8 lead_outreach_activities (Multi-touch outreach history and action plans)
CREATE TABLE IF NOT EXISTS lead_outreach_activities (
  id BIGSERIAL PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES lead_prospects(id) ON DELETE CASCADE,
  status pipeline_status_enum NOT NULL,
  followup_date DATE,
  notes TEXT NOT NULL,
  recorded_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.9 donor_outreach_activities (Touchpoint timeline and interaction history for retained donors)
CREATE TABLE IF NOT EXISTS donor_outreach_activities (
  id BIGSERIAL PRIMARY KEY,
  donor_id BIGINT NOT NULL REFERENCES donor_profiles(id) ON DELETE CASCADE,
  status engagement_status_enum NOT NULL,
  followup_date DATE,
  notes TEXT NOT NULL DEFAULT '',
  author_officer VARCHAR(100) DEFAULT 'System Admin',
  recorded_by BIGINT REFERENCES user_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.10 notifications (System notifications, cross-module workflow alerts, reminders)
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  title VARCHAR(150) NOT NULL,
  message TEXT NOT NULL,
  module VARCHAR(50) NOT NULL,
  type VARCHAR(50) NOT NULL,
  is_alert BOOLEAN NOT NULL DEFAULT FALSE,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_officer VARCHAR(100),
  link_url TEXT,
  user_id BIGINT REFERENCES user_accounts(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 4. PERFORMANCE INDEXES
-- ==============================================================================

CREATE INDEX IF NOT EXISTS idx_lead_prospects_pipeline_status ON lead_prospects(pipeline_status);
CREATE INDEX IF NOT EXISTS idx_lead_prospects_assigned_officer ON lead_prospects(assigned_officer);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_engagement_status ON donor_profiles(engagement_status);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_donor_type ON donor_profiles(donor_type);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_assigned_officer ON donor_profiles(assigned_officer);
CREATE INDEX IF NOT EXISTS idx_transactions_donor_id ON transactions(donor_id);
CREATE INDEX IF NOT EXISTS idx_transactions_clearance_status ON transactions(treasury_clearance_status);
CREATE INDEX IF NOT EXISTS idx_transactions_official_receipt_no ON transactions(official_receipt_no);
CREATE INDEX IF NOT EXISTS idx_cod_transaction_id ON certificate_of_donation(transaction_id);
CREATE INDEX IF NOT EXISTS idx_cod_donor_id ON certificate_of_donation(donor_id);
CREATE INDEX IF NOT EXISTS idx_user_accounts_email ON user_accounts(email_address);
CREATE INDEX IF NOT EXISTS idx_proposals_prospect_id ON proposals(prospect_id);
CREATE INDEX IF NOT EXISTS idx_renewals_donor_id ON renewals(donor_id);
CREATE INDEX IF NOT EXISTS idx_lead_prospects_assigned_officer_id ON lead_prospects(assigned_officer_id);
CREATE INDEX IF NOT EXISTS idx_donor_profiles_converted_from ON donor_profiles(converted_from_lead_id);
CREATE INDEX IF NOT EXISTS idx_lead_outreach_prospect_id ON lead_outreach_activities(prospect_id);
CREATE INDEX IF NOT EXISTS idx_lead_outreach_created_at ON lead_outreach_activities(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_donor_outreach_donor_id ON donor_outreach_activities(donor_id);
CREATE INDEX IF NOT EXISTS idx_donor_outreach_created_at ON donor_outreach_activities(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_module ON notifications(module);
CREATE INDEX IF NOT EXISTS idx_notifications_assigned_officer ON notifications(assigned_officer);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(is_read);

-- ==============================================================================
-- 5. UPDATED_AT TRIGGERS
-- ==============================================================================

DROP TRIGGER IF EXISTS trigger_update_lead_prospects ON lead_prospects;
CREATE TRIGGER trigger_update_lead_prospects
  BEFORE UPDATE ON lead_prospects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_donor_profiles ON donor_profiles;
CREATE TRIGGER trigger_update_donor_profiles
  BEFORE UPDATE ON donor_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_transactions ON transactions;
CREATE TRIGGER trigger_update_transactions
  BEFORE UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_certificate_of_donation ON certificate_of_donation;
CREATE TRIGGER trigger_update_certificate_of_donation
  BEFORE UPDATE ON certificate_of_donation
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_user_accounts ON user_accounts;
CREATE TRIGGER trigger_update_user_accounts
  BEFORE UPDATE ON user_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_proposals ON proposals;
CREATE TRIGGER trigger_update_proposals
  BEFORE UPDATE ON proposals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_renewals ON renewals;
CREATE TRIGGER trigger_update_renewals
  BEFORE UPDATE ON renewals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_officer_profiles ON officer_profiles;
CREATE TRIGGER trigger_update_officer_profiles
  BEFORE UPDATE ON officer_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_lead_outreach_activities ON lead_outreach_activities;
CREATE TRIGGER trigger_update_lead_outreach_activities
  BEFORE UPDATE ON lead_outreach_activities
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS trigger_update_notifications ON notifications;
CREATE TRIGGER trigger_update_notifications
  BEFORE UPDATE ON notifications
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ==============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

ALTER TABLE lead_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE donor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE donor_profiles_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE certificate_of_donation ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE officer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_outreach_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Allow authenticated service operations / staff by default:
CREATE POLICY "Allow authenticated users full access to lead_prospects"
  ON lead_prospects FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow authenticated users full access to donor_profiles"
  ON donor_profiles FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow authenticated users full access to transactions"
  ON transactions FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow authenticated users full access to certificate_of_donation"
  ON certificate_of_donation FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow authenticated users full access to user_accounts"
  ON user_accounts FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- proposals: only the Conversion module's roles. The role comes from the token (set at sign-in);
-- if the token has none, fall back to the role in user_accounts (Active accounts only).
CREATE OR REPLACE FUNCTION public.jwt_user_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(
    auth.jwt() -> 'app_metadata' ->> 'user_role',
    (SELECT ua.user_role::text FROM user_accounts ua
      WHERE ua.auth_user_id = auth.uid() AND ua.account_status = 'Active')
  )
$$;

CREATE POLICY "Care roles can read archived donors"
  ON donor_profiles_archive FOR SELECT TO authenticated
  USING (public.jwt_user_role() IN ('Donor Care Officer', 'System Administrator'));

-- created_by is set by the database from the signed-in user, so the browser cannot fake it.
CREATE OR REPLACE FUNCTION public.set_proposal_created_by()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_by := (SELECT id FROM user_accounts WHERE auth_user_id = auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_set_proposal_created_by ON proposals;
CREATE TRIGGER trigger_set_proposal_created_by
  BEFORE INSERT ON proposals
  FOR EACH ROW EXECUTE FUNCTION public.set_proposal_created_by();

CREATE POLICY "Conversion roles can read proposals"
  ON proposals FOR SELECT TO authenticated
  USING (public.jwt_user_role() IN ('Conversion Officer', 'Division Head', 'System Administrator'));

-- A new proposal always starts as Generated; it becomes Sent only through send_proposal().
CREATE POLICY "Conversion roles can create proposals"
  ON proposals FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Conversion Officer', 'Division Head', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Conversion roles can update proposals"
  ON proposals FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Conversion Officer', 'Division Head', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Conversion Officer', 'Division Head', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.

-- Send: mark the proposal Sent and move the prospect to Proposal Sent in ONE transaction.
-- Runs as the caller, so the policies above decide who may use it.
CREATE OR REPLACE FUNCTION public.send_proposal(
  p_proposal_id BIGINT,
  p_delivery delivery_preference_enum,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS proposals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sent proposals;
  prospect_email TEXT;
BEGIN
  -- An emailed PDF needs an address to go to. Checked first, so nothing is changed.
  IF p_delivery = 'Email PDF (Softcopy)' THEN
    SELECT lp.email_address INTO prospect_email
    FROM proposals p
    JOIN lead_prospects lp ON lp.id = p.prospect_id
    WHERE p.id = p_proposal_id;

    IF prospect_email IS NULL OR prospect_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
      RAISE EXCEPTION 'This prospect has no valid email address. Add one on the prospect record, or choose Postal Mail or Hand Delivered.';
    END IF;
  END IF;

  UPDATE proposals
  SET status = 'Sent',
      delivery_preference = p_delivery,
      dispatched_at = NOW(),
      email_subject = p_email_subject,
      email_body = p_email_body
  WHERE id = p_proposal_id AND status = 'Generated'
  RETURNING * INTO sent;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal % was not found, was already sent, or you are not allowed to send it', p_proposal_id;
  END IF;

  -- Only move forward: a prospect already at Proposal Sent or Secured Donor stays where it is.
  UPDATE lead_prospects
  SET pipeline_status = 'Proposal Sent'
  WHERE id = sent.prospect_id
    AND pipeline_status IN ('New Lead', 'Under Research', 'Outreach Started');

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_proposal(BIGINT, delivery_preference_enum, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_proposal(BIGINT, delivery_preference_enum, TEXT, TEXT) TO authenticated;

-- renewals: only the Retention module's roles (same pattern as proposals above).
-- created_by is set by the database from the signed-in user.
CREATE OR REPLACE FUNCTION public.set_renewal_created_by()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_by := (SELECT id FROM user_accounts WHERE auth_user_id = auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_set_renewal_created_by ON renewals;
CREATE TRIGGER trigger_set_renewal_created_by
  BEFORE INSERT ON renewals
  FOR EACH ROW EXECUTE FUNCTION public.set_renewal_created_by();

-- renewals: every signed-in role can read; Retention Officer, Donor Care Officer and System Administrator can write (matches canWrite in src/lib/access.ts).
DROP POLICY IF EXISTS "Signed-in roles can read renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can create renewals" ON renewals;
DROP POLICY IF EXISTS "Retention writers can update renewals" ON renewals;

CREATE POLICY "Signed-in roles can read renewals"
  ON renewals FOR SELECT TO authenticated
  USING (true);

-- A new renewal always starts as Generated; it becomes Sent only through the send function (DTI0-32).
CREATE POLICY "Retention writers can create renewals"
  ON renewals FOR INSERT TO authenticated
  WITH CHECK (
    public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator')
    AND status = 'Generated'
    AND dispatched_at IS NULL
  );

CREATE POLICY "Retention writers can update renewals"
  ON renewals FOR UPDATE TO authenticated
  USING (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'))
  WITH CHECK (public.jwt_user_role() IN ('Retention Officer', 'Donor Care Officer', 'System Administrator'));
-- No DELETE policy on purpose: saved letters are records and cannot be deleted from the app.

-- Generate: save the renewal letter, move the donor forward to 'Renewal Started' and add a
-- history line, all in ONE transaction. Runs as the caller, so the policies above decide who may use it.
CREATE OR REPLACE FUNCTION public.generate_renewal(
  p_donor_id BIGINT,
  p_template_id TEXT,
  p_letter_date DATE,
  p_signatory_name TEXT,
  p_signatory_title TEXT,
  p_letter_text TEXT,
  p_renewal_amount NUMERIC DEFAULT NULL
)
RETURNS renewals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  saved renewals;
  new_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM donor_profiles WHERE id = p_donor_id) THEN
    RAISE EXCEPTION 'Donor % was not found', p_donor_id;
  END IF;

  INSERT INTO renewals (
    donor_id, template_id, letter_date, signatory_name, signatory_title,
    letter_text, renewal_amount
  )
  VALUES (
    p_donor_id, p_template_id, p_letter_date, p_signatory_name, p_signatory_title,
    p_letter_text, p_renewal_amount
  )
  RETURNING * INTO saved;

  -- Only move forward: Renewal Started and Recommitted donors stay where they are.
  UPDATE donor_profiles
  SET engagement_status = 'Renewal Started'
  WHERE id = p_donor_id
    AND engagement_status IN ('Uncontacted', 'Followed-up', 'Lapsed Donor');

  SELECT engagement_status INTO new_status FROM donor_profiles WHERE id = p_donor_id;

  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    p_donor_id,
    new_status,
    'Renewal letter generated' ||
      CASE WHEN p_renewal_amount IS NOT NULL
           THEN ' (PHP ' || to_char(p_renewal_amount, 'FM999,999,999,990.00') || ')'
           ELSE '' END,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN saved;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_renewal(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_renewal(BIGINT, TEXT, DATE, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;


-- ------------------------------------------------------------------
-- 1. Lock: a renewal that is already Sent cannot be changed any more.
--    The letter, the amounts and the dispatch details are locked. The only change allowed
--    is Postgres clearing created_by (ON DELETE SET NULL) when the officer's account is deleted,
--    plus the updated_at stamp that goes with it.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_renewal_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent'
     AND (to_jsonb(NEW) - 'created_by' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'created_by' - 'updated_at') THEN
    RAISE EXCEPTION 'Renewal % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_renewal_changes ON renewals;
CREATE TRIGGER trigger_block_sent_renewal_changes
  BEFORE UPDATE ON renewals
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_renewal_changes();

-- ------------------------------------------------------------------
-- 2. send_renewal(): in ONE transaction
--      a) refuse an email send when the donor has no valid email address,
--      b) mark the renewal Sent (only if it is still Generated) and stamp the time,
--      c) add a line to the donor's history (donor_outreach_activities).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Renewal screen's server action: supabase.rpc('send_renewal', {...}).
--    Runs as the caller, so the renewals policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_renewal(
  p_renewal_id BIGINT,
  p_delivery delivery_preference_enum,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS renewals
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  sent renewals;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
BEGIN
  -- An emailed PDF needs an address to go to. Checked first, so nothing is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  IF p_delivery = 'Email PDF (Softcopy)' THEN
    SELECT dp.email_address INTO donor_email
    FROM renewals r
    JOIN donor_profiles dp ON dp.id = r.donor_id
    WHERE r.id = p_renewal_id;

    IF donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
      RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or choose Postal Mail or Hand Delivered.';
    END IF;
  END IF;

  UPDATE renewals
  SET status = 'Sent',
      delivery_preference = p_delivery,
      dispatched_at = NOW(),
      email_subject = p_email_subject,
      email_body = p_email_body
  WHERE id = p_renewal_id AND status = 'Generated'
  RETURNING * INTO sent;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Renewal % was not found, was already sent, or you are not allowed to send it', p_renewal_id;
  END IF;

  -- The donor's status stays as it is; the history line records what it was at the time.
  SELECT engagement_status INTO donor_status FROM donor_profiles WHERE id = sent.donor_id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    sent.donor_id,
    donor_status,
    'Renewal letter sent by ' || p_delivery::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_renewal(BIGINT, delivery_preference_enum, TEXT, TEXT) TO authenticated;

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

-- ------------------------------------------------------------------
-- 4. Lock: a thank-you letter that is already Sent cannot be changed any more.
--    The letter, the amount and the dispatch details are locked. The only change allowed
--    is Postgres clearing created_by (ON DELETE SET NULL) when the officer's account is deleted,
--    plus the updated_at stamp that goes with it.
--    (Reopening one will need a higher role's approval; that is a separate feature.)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_sent_thank_you_letter_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Sent'
     AND (to_jsonb(NEW) - 'created_by' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'created_by' - 'updated_at') THEN
    RAISE EXCEPTION 'Thank-you letter % has already been sent and can no longer be changed.', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_block_sent_thank_you_letter_changes ON thank_you_letters;
CREATE TRIGGER trigger_block_sent_thank_you_letter_changes
  BEFORE UPDATE ON thank_you_letters
  FOR EACH ROW EXECUTE FUNCTION public.block_sent_thank_you_letter_changes();

-- ------------------------------------------------------------------
-- 5. send_thank_you_letter(): in ONE transaction
--      a) check the letter is still Generated and its transaction is in Dispatch Preparation
--         (or already Transaction Finalized),
--      b) refuse an email send when the donor has no valid email address,
--      c) mark the letter Sent, stamp the time and save the email subject and message,
--      d) finalize the transaction: status Transaction Finalized, fulfillment_date = today (Manila),
--         keeping a fulfillment_date that is already set,
--      e) add a line to the donor's history (donor_outreach_activities).
--    The delivery is NOT a parameter: the letter already holds it (the letter text depends on it).
--    The donor's engagement_status is NOT changed.
--    Called by the Send Receipt screen's server action: supabase.rpc('send_thank_you_letter', {...}).
--    Runs as the caller, so the thank_you_letters policies decide who may use it.
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_thank_you_letter(
  p_letter_id BIGINT,
  p_email_subject TEXT DEFAULT NULL,
  p_email_body TEXT DEFAULT NULL
)
RETURNS thank_you_letters
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  letter thank_you_letters;
  sent thank_you_letters;
  tx transactions;
  donor_email TEXT;
  donor_status engagement_status_enum;
  actor_id BIGINT;
  actor_name TEXT;
  by_email BOOLEAN;
BEGIN
  -- FOR UPDATE locks the row, and a role without the update policy simply finds nothing.
  SELECT * INTO letter FROM thank_you_letters WHERE id = p_letter_id FOR UPDATE;
  IF NOT FOUND OR letter.status <> 'Generated' THEN
    RAISE EXCEPTION 'Thank-you letter % was not found, was already sent, or you are not allowed to send it', p_letter_id;
  END IF;

  SELECT * INTO tx FROM transactions WHERE id = letter.transaction_id FOR UPDATE;
  IF tx.treasury_clearance_status NOT IN ('Dispatch Preparation', 'Transaction Finalized') THEN
    RAISE EXCEPTION 'Transaction % is no longer ready for dispatch, so its thank-you letter cannot be sent', tx.id;
  END IF;

  SELECT dp.email_address, dp.engagement_status
    INTO donor_email, donor_status
    FROM donor_profiles dp
   WHERE dp.id = tx.donor_id;

  -- An emailed PDF needs an address to go to. Checked before anything is changed.
  -- Same pattern as isValidEmail() in the app: name@domain.tld with no spaces.
  by_email := letter.delivery_preference = 'Email PDF (Softcopy)';
  IF by_email AND (donor_email IS NULL OR donor_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') THEN
    RAISE EXCEPTION 'This donor has no valid email address. Add one on the donor record, or go back and regenerate the letter with Postal Mail or Hand Delivered.';
  END IF;

  UPDATE thank_you_letters
     SET status = 'Sent',
         dispatched_at = NOW(),
         email_subject = CASE WHEN by_email THEN p_email_subject END,
         email_body = CASE WHEN by_email THEN p_email_body END
   WHERE id = p_letter_id
   RETURNING * INTO sent;

  -- Sending finalizes the transaction. A fulfillment_date that is already set is kept.
  UPDATE transactions
     SET treasury_clearance_status = 'Transaction Finalized',
         fulfillment_date = COALESCE(fulfillment_date, (NOW() AT TIME ZONE 'Asia/Manila')::date)
   WHERE id = tx.id;

  -- Who did it: the signed-in officer's name if they have a profile, else a generic label.
  SELECT ua.id, op.full_name
    INTO actor_id, actor_name
    FROM user_accounts ua
    LEFT JOIN officer_profiles op ON op.user_id = ua.id
   WHERE ua.auth_user_id = auth.uid();

  -- The donor's status stays as it is; the history line records what it was at the time.
  INSERT INTO donor_outreach_activities (donor_id, status, notes, author_officer, recorded_by)
  VALUES (
    tx.donor_id,
    donor_status,
    'Thank-you letter (OR No. ' || tx.official_receipt_no || ') sent by ' || letter.delivery_preference::text,
    COALESCE(actor_name, 'System Admin'),
    actor_id
  );

  RETURN sent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_thank_you_letter(BIGINT, TEXT, TEXT) TO authenticated;

CREATE POLICY "Allow authenticated users full access to officer_profiles"
  ON officer_profiles FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow authenticated users full access to lead_outreach_activities"
  ON lead_outreach_activities FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE POLICY "Allow authenticated users full access to notifications"
  ON notifications FOR ALL TO authenticated USING (true) WITH CHECK (true);
