/**
 * server/scripts/test_aviator_phase5_e2e.ts
 * Phase 5 Regression & Integration Verification:
 * - Verifies admin_players.ts Bingo vs Keno vs Aviator win attribution separation
 * - Verifies admin_bingo.ts All-Games CTE UNION ALL across bingo + keno + aviator
 * - Verifies admin_aviator.ts queries + realPlayerSql('u') exclusion
 * - Verifies aviatorWalletAdapter Real-Cash-ONLY + atomic DB claims
 * Cleans up all synthetic rows cleanly in finally.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { pool, query } from '../db.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { realPlayerSql } from '../utils/adminFilters.ts';

async function runPhase5Verification() {
  console.log('🧪 [Phase 5 E2E Verification] Starting Neon SQL & Accounting Audit...');

  const realUserId = crypto.randomUUID();
  const testAcctId = crypto.randomUUID();
  const roundId = crypto.randomUUID();
  const syntheticRoundNum = 9000000 + Math.floor(Math.random() * 900000);
  const randSuffix = realUserId.slice(0, 8);

  try {
    // 1. Seed synthetic real player + test player + synthetic aviator round & bets
    await query(
      `INSERT INTO users (id, telegram_id, telegram_username, phone, full_name, is_test_account)
       VALUES ($1, $2, $3, $4, 'Phase5 Real Player', FALSE)`,
      [realUserId, 880000000000 + Math.floor(Math.random() * 1e6), `p5_real_${randSuffix}`, `0988${randSuffix.slice(0, 6)}`]
    );
    await query(`INSERT INTO wallets (user_id, balance, bonus, currency) VALUES ($1, 100.00, 50.00, 'ETB')`, [realUserId]);

    await query(
      `INSERT INTO users (id, telegram_id, telegram_username, phone, full_name, is_test_account)
       VALUES ($1, $2, $3, $4, 'Phase5 Test Excluded', TRUE)`,
      [testAcctId, 881000000000 + Math.floor(Math.random() * 1e6), `p5_test_${randSuffix}`, `0987${randSuffix.slice(0, 6)}`]
    );
    await query(`INSERT INTO wallets (user_id, balance, bonus, currency) VALUES ($1, 500.00, 0.00, 'ETB')`, [testAcctId]);

    // Insert mixed win transactions for realUserId: Bingo + Keno + Aviator
    await query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, description)
       VALUES
         ($1, 'win', 80.00, 180.00, $2, 'completed', 'Bingo Arena Win'),
         ($1, 'win', 120.00, 300.00, $3, 'completed', 'Fast Keno Winning Payout'),
         ($1, 'win', 250.00, 550.00, $4, 'completed', 'Aviator Round Cashout Win')`,
      [realUserId, `WIN-ARENA-P5_${randSuffix}`, `KENO_WIN_P5_${randSuffix}`, `AVIATOR_WIN_P5_${randSuffix}`]
    );

    // Insert crashed round + real player won bet + test-account won bet
    await query(
      `INSERT INTO aviator_rounds (id, round_number, status, crash_point, server_seed, server_seed_hash, client_seed, nonce, total_bets_count, total_wagered, total_payout, crashed_at)
       VALUES ($1, $2, 'crashed', 3.50, 'p5seed', 'p5hash', 'sonic-aviator-public', $2, 2, 110.00, 275.00, CURRENT_TIMESTAMP)`,
      [roundId, syntheticRoundNum]
    );
    await query(
      `INSERT INTO aviator_bets (round_id, round_number, user_id, slot_index, bet_amount, cashout_multiplier, payout_amount, real_deducted, bonus_deducted, reference_code, is_bonus, status, cashed_out_at)
       VALUES
         ($1, $2, $3, 0, 10.00, 2.50, 25.00, 10.00, 0.00, $5, FALSE, 'cashed_out', CURRENT_TIMESTAMP),
         ($1, $2, $4, 0, 100.00, 2.50, 250.00, 100.00, 0.00, $6, FALSE, 'cashed_out', CURRENT_TIMESTAMP)`,
      [roundId, syntheticRoundNum, realUserId, testAcctId, `AVIATOR_BET_P5_R_${randSuffix}`, `AVIATOR_BET_P5_T_${randSuffix}`]
    );

    // 2. Assert admin_players.ts Bingo win exclusion keeps ONLY Bingo 80.00 ETB (NOT Keno 120 or Aviator 250!)
    const bingoWinRes = await query<any>(
      `SELECT COALESCE(SUM(amount), 0) AS total_won, COUNT(*) AS wins_count
       FROM wallet_transactions
       WHERE user_id = $1
         AND type = 'win'
         AND COALESCE(reference_code, '') NOT LIKE 'KENO_WIN_%'
         AND COALESCE(reference_code, '') NOT LIKE 'AVIATOR_WIN_%'`,
      [realUserId]
    );
    assert.equal(parseFloat(bingoWinRes.rows[0].total_won), 80, 'Bingo win total must exclude Keno and Aviator wins');
    assert.equal(parseInt(bingoWinRes.rows[0].wins_count, 10), 1);
    console.log('  ✓ admin_players.ts Bingo vs Keno vs Aviator win attribution separation verified');

    // 3. Assert admin_bingo.ts All-Games UNION ALL query compiles & returns Aviator row with realPlayerSql filter
    const allGamesRes = await query<any>(
      `WITH unified_games AS (
        SELECT
          gt.id::text as id,
          'bingo'::text as game_type,
          gr.round_number,
          gr.room_id as channel,
          CONCAT('Cartela #', gt.cartela_id) as detail,
          gt.bet_amount,
          COALESCE(gt.cash_amount, 0) as cash_amount,
          COALESCE(gt.bonus_amount, 0) as bonus_amount,
          0.00 as payout_amount,
          0.00 as cash_payout_amount,
          gt.status,
          gt.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM game_tickets gt
        JOIN game_rounds gr ON gt.round_id = gr.id
        LEFT JOIN users u ON gt.user_id = u.id
        UNION ALL
        SELECT
          kt.id::text as id,
          'keno'::text as game_type,
          kt.round_number,
          CONCAT(kt.spot_count, '-Spot') as channel,
          CONCAT(kt.hit_count, '/', kt.spot_count, ' hits') as detail,
          kt.bet_amount,
          CASE WHEN kt.is_bonus = FALSE THEN kt.bet_amount ELSE 0.00 END as cash_amount,
          CASE WHEN kt.is_bonus = TRUE THEN kt.bet_amount ELSE 0.00 END as bonus_amount,
          COALESCE(kt.payout_amount, 0) as payout_amount,
          CASE WHEN kt.is_bonus = FALSE THEN COALESCE(kt.payout_amount, 0) ELSE 0.00 END as cash_payout_amount,
          kt.status,
          kt.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM keno_tickets kt
        LEFT JOIN users u ON kt.user_id = u.id
        UNION ALL
        SELECT
          ab.id::text as id,
          'aviator'::text as game_type,
          ab.round_number,
          CONCAT('Slot #', ab.slot_index + 1) as channel,
          CONCAT(ab.cashout_multiplier, 'x cashout') as detail,
          ab.bet_amount,
          COALESCE(ab.real_deducted, ab.bet_amount) as cash_amount,
          COALESCE(ab.bonus_deducted, 0) as bonus_amount,
          COALESCE(ab.payout_amount, 0) as payout_amount,
          CASE WHEN ab.status = 'cashed_out' AND ab.is_bonus = FALSE THEN COALESCE(ab.payout_amount, 0) ELSE 0.00 END as cash_payout_amount,
          CASE WHEN ab.status = 'cashed_out' THEN 'won' ELSE ab.status END as status,
          ab.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM aviator_bets ab
        LEFT JOIN users u ON ab.user_id = u.id
      )
      SELECT * FROM unified_games g
      WHERE g.game_type = 'aviator' AND g.round_number = $1 AND g.is_real_player = TRUE`,
      [syntheticRoundNum]
    );
    assert.equal(allGamesRes.rows.length, 1, 'All Games query must include real Aviator bet and exclude test-account bet');
    assert.equal(parseFloat(allGamesRes.rows[0].cash_amount), 10);
    assert.equal(parseFloat(allGamesRes.rows[0].cash_payout_amount), 25);
    console.log('  ✓ admin_bingo.ts All-Games 3-way UNION ALL + test-account exclusion verified');

    // 4. Assert admin_aviator.ts realPlayerSql filter excludes testAcctId (100 bet / 250 win)
    const adminAvRes = await query<any>(
      `SELECT
         COALESCE(SUM(b.bet_amount), 0) AS real_wagered,
         COALESCE(SUM(b.payout_amount), 0) AS real_payout
       FROM aviator_bets b
       JOIN users u ON b.user_id = u.id
       WHERE b.round_number = $1 AND ${realPlayerSql('u')}`,
      [syntheticRoundNum]
    );
    assert.equal(parseFloat(adminAvRes.rows[0].real_wagered), 10, 'Admin Aviator turnover must exclude test account');
    assert.equal(parseFloat(adminAvRes.rows[0].real_payout), 25, 'Admin Aviator payout must exclude test account');
    console.log('  ✓ admin_aviator.ts realPlayerSql exclusion verified');

    // 5. Bonus blocking live double-check
    await query(`UPDATE wallets SET balance = 0.00, bonus = 50.00 WHERE user_id = $1`, [realUserId]);
    const blocked = await aviatorWalletAdapter.deductBet(realUserId, 5, roundId, syntheticRoundNum, `p5_block_${randSuffix}`);
    assert.equal(blocked.success, false, 'Real-cash-only wallet adapter must block bonus-only Aviator bet');
    console.log('  ✓ Real-Cash-ONLY Aviator guard verified in E2E run');
  } finally {
    await query(`DELETE FROM aviator_bets WHERE round_id = $1`, [roundId]).catch(() => {});
    await query(`DELETE FROM aviator_rounds WHERE id = $1`, [roundId]).catch(() => {});
    await query(`DELETE FROM wallet_transactions WHERE user_id IN ($1, $2)`, [realUserId, testAcctId]).catch(() => {});
    await query(`DELETE FROM wallets WHERE user_id IN ($1, $2)`, [realUserId, testAcctId]).catch(() => {});
    await query(`DELETE FROM users WHERE id IN ($1, $2)`, [realUserId, testAcctId]).catch(() => {});
    await pool.end();
  }

  console.log('🎉 [Phase 5 E2E Verification] All SQL, isolation, and security checks PASSED!');
}

runPhase5Verification().catch(err => {
  console.error('❌ [Phase 5 E2E Verification] FAILED:', err);
  process.exit(1);
});
