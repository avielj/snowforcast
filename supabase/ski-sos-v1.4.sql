-- ============================================================================
-- SnowForecast — ski schema v1.4: SOS flag on friend shares
-- (supabase/ski-sos-v1.4.sql)
--
-- Adds ONE optional column to ski.friend_shares:
--   is_sos boolean NOT NULL DEFAULT false
--
-- A share row with is_sos = true is a normal position share (same trip,
-- same 60-minute expiry, same RLS) that additionally tells trip members
-- "this person needs help". The client (sf-sync.js) sends is_sos ONLY
-- when the user has raised an SOS, and retries WITHOUT the column when
-- the project does not have it yet (PGRST204) — so this file is safe to
-- apply before or after the client ships, and the app keeps working
-- (locally + via ?f= links, whose payload carries the same flag) until
-- it is applied.
--
-- ski.active_friend_shares is defined as SELECT * over friend_shares,
-- so the new column flows through the view automatically — no view
-- change needed. No new policies: the existing friend_shares policies
-- (member-scoped SELECT, self INSERT) already cover the column.
--
-- Idempotent: safe to re-run. Run in the Supabase SQL Editor.
-- ============================================================================

ALTER TABLE ski.friend_shares
  ADD COLUMN IF NOT EXISTS is_sos boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN ski.friend_shares.is_sos IS
  'v1.4: true = this position share is an SOS alert to the trip crew.';
