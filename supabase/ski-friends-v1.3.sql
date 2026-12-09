-- ============================================================================
-- SnowForecast — persistent friends list + friend blocks (Supabase)
-- Version: v1.3 — 2026-12-09
-- Project: Aviel's EXISTING Supabase project ("options",
-- https://zryunaixiaxlxedlvlyv.supabase.co). Do NOT create a new project.
-- Repo: avielj/snowforcast (static Vercel site)
--
-- RUN THIS FILE ONLY AFTER ski-schema.sql (v1.1.2) AND
-- ski-stats-vacations.sql (v1.2.1) HAVE BEEN RUN.
--   Supabase Dashboard -> SQL Editor -> paste this whole file -> Run.
--   Re-running is safe (IF NOT EXISTS / CREATE OR REPLACE /
--   DROP POLICY IF EXISTS / DROP TRIGGER IF EXISTS / CREATE UNIQUE
--   INDEX IF NOT EXISTS). One transaction: either the whole migration
--   lands or nothing does.
--
-- What this file does (all ADDITIVE — no existing table, column, policy,
-- trigger, view, or function is touched):
--   §1  ski.friends        — one row per friend a user added. Until now
--       the friends list lived ONLY on-device (localStorage
--       'sf-friends'); the owner decided 2026-12-09 that it must live in
--       the database so it survives device changes and syncs.
--   §2  ski.friend_blocks  — who a user blocks, by any of four
--       identifiers (account id, normalised name, email, or the sender
--       id carried by `?f=` links).
--   §3  ski.claim_friend_links() — on sign-in, resolves pending friend
--       rows that were added by email: fills peer_user_id and flips
--       status to 'active'. Called by the client after login:
--         supabase.rpc('claim_friend_links', {}, { schema: 'ski' })
--
-- This file SUPERSEDES §1–§2 of ski-schema-v1.2-proposal.sql (the old
-- proposal, never applied): the column is peer_email (not email), the
-- per-friend `blocked` flag is gone (blocking lives only in
-- ski.friend_blocks), friends carry source / local_id, blocks carry
-- blocked_fid, and the RLS policies are four separate owner-only
-- policies per table (not one FOR ALL policy).
--
-- PRIVACY SUMMARY
--   * Friends and blocks are strictly owner-only: a user can read,
--     insert, update, and delete ONLY rows where owner_id = auth.uid().
--     Nobody can list, read, or even confirm the existence of another
--     user's friends or blocks. There is no cross-user read path and no
--     function in this file returns another user's rows.
--   * claim_friend_links() is the one deliberate exception in shape, not
--     in exposure: it WRITES the caller's own id into other users'
--     friend rows that already name the caller's email, and returns
--     only a COUNT. It returns no names, no emails, no owner ids — the
--     caller learns only how many pending invites were waiting for the
--     email address they themselves signed in with.
--   * `anon` gets nothing: no grant on either table, and the function
--     is granted to `authenticated` only.
--
-- Requirements: PostgreSQL 15+ (same as ski-schema.sql). Uses
-- ski.set_updated_at(), created by ski-schema.sql §2 — another reason
-- v1.1.2 must run first.
-- ============================================================================

BEGIN;

-- --------------------------------------------------------------------------
-- §1. ski.friends — one row per friend the owner added
--
--    A row starts life in one of three ways (source):
--      'manual' — typed in by hand (usually an email invite: peer_email
--                 set, peer_user_id NULL, status 'invited');
--      'link'   — added from a `?f=` share link (peer may or may not
--                 have an account yet);
--      'trip'   — added from a trip's member list (peer_user_id known).
--    status is 'invited' until the peer is resolved to an account
--    (peer_user_id filled, by the client when it learns it, or by
--    ski.claim_friend_links() when the peer signs in), then 'active'.
--    peer_email is stored lowercased BY THE CLIENT; claim matching in
--    §3 lowercases the sign-in email to meet it.
--    local_id is the client's stable id for the row (same pattern as
--    trips.local_id / recordings.local_id in v1.1 §9): it lets the
--    offline-first client upsert idempotently and lets a second device
--    find the server row for a locally-created friend. Nullable —
--    rows created before the client sends it stay valid.
--    The three partial UNIQUE indexes are the dedupe contract: at most
--    one row per (owner, email), per (owner, peer account), and per
--    (owner, local_id) — while rows that lack an identifier never
--    collide on it (a partial index ignores NULLs entirely).
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ski.friends (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  peer_user_id uuid        REFERENCES auth.users (id) ON DELETE SET NULL,
  peer_email   text,
  display_name text        NOT NULL DEFAULT '',
  source       text        NOT NULL DEFAULT 'manual'
               CHECK (source IN ('manual', 'link', 'trip')),
  status       text        NOT NULL DEFAULT 'invited'
               CHECK (status IN ('invited', 'active')),
  local_id     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS friends_owner_idx
  ON ski.friends (owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS friends_owner_peer_email_idx
  ON ski.friends (owner_id, peer_email)
  WHERE peer_email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS friends_owner_peer_user_idx
  ON ski.friends (owner_id, peer_user_id)
  WHERE peer_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS friends_owner_local_id_idx
  ON ski.friends (owner_id, local_id)
  WHERE local_id IS NOT NULL;

-- Keep updated_at honest without app code having to remember it
-- (ski.set_updated_at() is defined in ski-schema.sql §2).
DROP TRIGGER IF EXISTS friends_set_updated_at ON ski.friends;
CREATE TRIGGER friends_set_updated_at
  BEFORE UPDATE ON ski.friends
  FOR EACH ROW EXECUTE FUNCTION ski.set_updated_at();

-- --------------------------------------------------------------------------
-- §2. ski.friend_blocks — who the owner blocks
--
--    One row per block. A block names its target by whichever identifier
--    the owner had at block time — the CHECK requires at least one:
--      blocked_user_id — the person has an account and we know its id;
--      blocked_name    — normalised display name (lowercased by the
--                        client), for link-senders with no account;
--      blocked_email   — the invited email, before any account exists;
--      blocked_fid     — the sender id carried by `?f=` share links.
--    blocked_user_id is ON DELETE CASCADE (a block on a deleted account
--    is meaningless), unlike friends.peer_user_id (SET NULL — the
--    friend row itself is still the owner's data).
--    Enforcement stays where it already lives (client-side filtering of
--    incoming shares + the sync pull); this table is the persistent,
--    cross-device record of the owner's block decisions. Blocking does
--    NOT stop the blocked person from seeing the owner's trip shares —
--    shares are trip-wide (friend_shares has no per-recipient target).
--    Each identifier gets its own partial UNIQUE index so the same
--    block cannot be recorded twice, while rows blocked by a different
--    identifier never collide.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ski.friend_blocks (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  blocked_user_id uuid        REFERENCES auth.users (id) ON DELETE CASCADE,
  blocked_name    text,
  blocked_email   text,
  blocked_fid     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (blocked_user_id IS NOT NULL
         OR blocked_name IS NOT NULL
         OR blocked_email IS NOT NULL
         OR blocked_fid IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS friend_blocks_owner_idx
  ON ski.friend_blocks (owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS friend_blocks_owner_user_idx
  ON ski.friend_blocks (owner_id, blocked_user_id)
  WHERE blocked_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS friend_blocks_owner_name_idx
  ON ski.friend_blocks (owner_id, blocked_name)
  WHERE blocked_name IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS friend_blocks_owner_email_idx
  ON ski.friend_blocks (owner_id, blocked_email)
  WHERE blocked_email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS friend_blocks_owner_fid_idx
  ON ski.friend_blocks (owner_id, blocked_fid)
  WHERE blocked_fid IS NOT NULL;

-- --------------------------------------------------------------------------
-- §3. ski.claim_friend_links() — resolve email invites on sign-in
--
--    The gap this closes: a friend row added by email has peer_email
--    set but peer_user_id NULL, and RLS forbids the owner from looking
--    the peer up in auth.users — only the peer can prove "that email
--    is me", by signing in. So after login the client calls:
--        supabase.rpc('claim_friend_links', {}, { schema: 'ski' })
--    and this SECURITY DEFINER function stamps the CALLER's id onto
--    every pending row that names the caller's own email, flipping
--    those rows to status 'active'. The caller can never claim anyone
--    else's invites (the email comes from the caller's own auth.users
--    row, never from a parameter), never claims their OWN rows
--    (owner_id <> auth.uid() — you are not your own friend), and never
--    overwrites a row already claimed by someone else (peer_user_id
--    IS NULL). Returns how many rows were claimed: 0 for a signed-in
--    user nobody has added, and 0 when there is no signed-in caller
--    (e.g. a raw SQL-Editor call with no JWT).
-- --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ski.claim_friend_links()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ski, pg_catalog
AS $$
DECLARE
  v_email text;
  n integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 0;
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = auth.uid();
  IF v_email IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE ski.friends
  SET peer_user_id = auth.uid(),
      status = 'active'
  WHERE peer_email = lower(v_email)
    AND peer_user_id IS NULL
    AND owner_id <> auth.uid();

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- --------------------------------------------------------------------------
-- §4. Row Level Security — on, on both tables, owner-only, no exceptions
-- --------------------------------------------------------------------------
ALTER TABLE ski.friends       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ski.friend_blocks ENABLE ROW LEVEL SECURITY;

-- ---- ski.friends ----
DROP POLICY IF EXISTS friends_select_own ON ski.friends;
CREATE POLICY friends_select_own ON ski.friends
  FOR SELECT USING (owner_id = auth.uid());

DROP POLICY IF EXISTS friends_insert_own ON ski.friends;
CREATE POLICY friends_insert_own ON ski.friends
  FOR INSERT WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS friends_update_own ON ski.friends;
CREATE POLICY friends_update_own ON ski.friends
  FOR UPDATE USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS friends_delete_own ON ski.friends;
CREATE POLICY friends_delete_own ON ski.friends
  FOR DELETE USING (owner_id = auth.uid());

-- ---- ski.friend_blocks ----
DROP POLICY IF EXISTS friend_blocks_select_own ON ski.friend_blocks;
CREATE POLICY friend_blocks_select_own ON ski.friend_blocks
  FOR SELECT USING (owner_id = auth.uid());

DROP POLICY IF EXISTS friend_blocks_insert_own ON ski.friend_blocks;
CREATE POLICY friend_blocks_insert_own ON ski.friend_blocks
  FOR INSERT WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS friend_blocks_update_own ON ski.friend_blocks;
CREATE POLICY friend_blocks_update_own ON ski.friend_blocks
  FOR UPDATE USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS friend_blocks_delete_own ON ski.friend_blocks;
CREATE POLICY friend_blocks_delete_own ON ski.friend_blocks
  FOR DELETE USING (owner_id = auth.uid());

-- --------------------------------------------------------------------------
-- §5. Grants — signed-in users only; `anon` gets nothing on either table
--    (service_role bypasses RLS by design; it is never used by the web
--    app. The v1 ALTER DEFAULT PRIVILEGES already covers future tables
--    created by the same role; these explicit grants make this file
--    self-sufficient if it is ever run on its own.)
-- --------------------------------------------------------------------------
GRANT USAGE ON SCHEMA ski TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ski.friends TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ski.friend_blocks TO authenticated;
GRANT EXECUTE ON FUNCTION ski.claim_friend_links() TO authenticated;

COMMIT;

-- ============================================================================
-- Verify (run these in the SQL Editor after the block above succeeds):
--   SELECT table_name FROM information_schema.tables
--     WHERE table_schema = 'ski' ORDER BY 1;
--   -- expect: friend_blocks and friends now present alongside
--   --         friend_shares, recordings, share_links, trip_members,
--   --         trips, vacations (8 tables)
--   SELECT tablename, rowsecurity FROM pg_tables
--     WHERE schemaname = 'ski'
--       AND tablename IN ('friends', 'friend_blocks');
--   -- expect: rowsecurity = true on both tables
--   SELECT policyname FROM pg_policies
--     WHERE schemaname = 'ski'
--       AND tablename IN ('friends', 'friend_blocks')
--     ORDER BY 1;
--   -- expect: 8 policies — friend_blocks_delete_own,
--   --         friend_blocks_insert_own, friend_blocks_select_own,
--   --         friend_blocks_update_own, friends_delete_own,
--   --         friends_insert_own, friends_select_own, friends_update_own
--   SELECT ski.claim_friend_links();
--   -- expect: 0 when run as a signed-in user nobody has added as a
--   --         friend (run it from the app / a JWT context — in the SQL
--   --         Editor there is no auth.uid(), so it also returns 0)
--   SELECT has_table_privilege('anon', 'ski.friends', 'SELECT'),
--          has_table_privilege('anon', 'ski.friend_blocks', 'SELECT');
--   -- expect: false, false — anon can read neither table
-- ============================================================================
