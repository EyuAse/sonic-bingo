-- ============================================================================
-- Sonic Bingo: Aviator 100% Additive Schema Migration
-- Touches ZERO existing Bingo, Fast Keno, Deposit, Withdrawal, or User columns.
-- Rollback (if ever needed before live use):
--   DROP TABLE IF EXISTS aviator_bets;
--   DROP TABLE IF EXISTS aviator_rounds;
--   DELETE FROM game_feature_flags WHERE game_key = 'aviator';
-- ============================================================================

-- 1. Standalone Aviator Rounds Table (Provably Fair seeds & crash history)
CREATE TABLE IF NOT EXISTS aviator_rounds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_number BIGSERIAL UNIQUE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'flying', 'crashed', 'cancelled')),
    crash_point NUMERIC(10, 2) NOT NULL CHECK (crash_point >= 1.00),
    server_seed VARCHAR(128) NOT NULL,
    server_seed_hash VARCHAR(64) NOT NULL,
    client_seed VARCHAR(64) NOT NULL DEFAULT 'sonic-aviator-public',
    nonce BIGINT NOT NULL,
    total_bets_count INT NOT NULL DEFAULT 0,
    total_wagered NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    total_payout NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    crashed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_aviator_rounds_round_number ON aviator_rounds(round_number DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_rounds_status ON aviator_rounds(status);
CREATE INDEX IF NOT EXISTS idx_aviator_rounds_crashed_at ON aviator_rounds(crashed_at DESC);

-- 2. Standalone Aviator Bets Table (Dual-slot bets, auto-cashout & settlements)
CREATE TABLE IF NOT EXISTS aviator_bets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id UUID NOT NULL REFERENCES aviator_rounds(id) ON DELETE CASCADE,
    round_number BIGINT NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slot_index SMALLINT NOT NULL DEFAULT 0 CHECK (slot_index IN (0, 1)),
    bet_amount NUMERIC(12, 2) NOT NULL CHECK (bet_amount >= 1.00 AND bet_amount <= 10000.00),
    auto_cashout NUMERIC(10, 2),
    cashout_multiplier NUMERIC(10, 2),
    payout_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    real_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    bonus_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    reference_code VARCHAR(100) NOT NULL DEFAULT '',
    is_bonus BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cashed_out', 'lost', 'refunded', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cashed_out_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_id ON aviator_bets(round_id);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_number ON aviator_bets(round_number DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_user_id ON aviator_bets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_status ON aviator_bets(status);
CREATE INDEX IF NOT EXISTS idx_aviator_bets_payout ON aviator_bets(payout_amount DESC) WHERE status = 'cashed_out';

-- 3. Standalone Feature Flags Table (Fail-closed until Admin enables)
CREATE TABLE IF NOT EXISTS game_feature_flags (
    game_key VARCHAR(50) PRIMARY KEY,
    status VARCHAR(20) NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled', 'canary', 'enabled', 'maintenance')),
    rollout_percent INT NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
    allowed_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    min_bet NUMERIC(10, 2) NOT NULL DEFAULT 2.00,
    max_bet NUMERIC(10, 2) NOT NULL DEFAULT 500.00,
    max_payout_per_ticket NUMERIC(12, 2) NOT NULL DEFAULT 20000.00,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Seed Aviator flag as 'disabled' initially for zero-risk phased rollout
INSERT INTO game_feature_flags (game_key, status, rollout_percent, allowed_user_ids, min_bet, max_bet, max_payout_per_ticket)
VALUES ('aviator', 'disabled', 0, '[]'::jsonb, 1.00, 500.00, 20000.00)
ON CONFLICT (game_key) DO NOTHING;
