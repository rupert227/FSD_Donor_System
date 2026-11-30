-- ==============================================================================
-- Clear the seeded action plans.
-- File: supabase/changes/2026-11-29-clear-action-plans.sql
--
-- Every prospect had a canned "Next Step Action Plan" from the seed data. Action
-- plans are written by the officers, so they all start empty. Run after
-- 2026-11-23-link-prospects-and-donors.sql, which had filled them in.
-- The updated_at trigger is paused so the prospects keep their real
-- "last updated" dates.
-- ==============================================================================

BEGIN;

ALTER TABLE lead_prospects DISABLE TRIGGER trigger_update_lead_prospects;

UPDATE lead_prospects
SET next_step_action_plan = NULL
WHERE next_step_action_plan IS NOT NULL;

ALTER TABLE lead_prospects ENABLE TRIGGER trigger_update_lead_prospects;

COMMIT;
