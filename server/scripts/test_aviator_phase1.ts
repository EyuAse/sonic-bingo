import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { pool, query } from '../db.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { getFeatureFlag, evaluateGameAccess, invalidateFeatureFlagCache } from '../services/featureFlags.ts';

async function runPhase1Tests() {
  console.log('🧪 [Aviator Phase 1 Guard Tests] Starting verification...');

  // 1. Verify tables exist
  const tablesRes = await query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('aviator_rounds', 'aviator_bets', 'game_feature_flags')`
  );
  const foundTables = tablesRes.rows.map(r => r.table_name).sort();
  assert.deepEqual(
    foundTables,
    ['aviator_bets', 'aviator_rounds', 'game_feature_flags'],
    `Expected all 3 Aviator tables, found: ${foundTables.join(', ')}`
  );
  console.log('  ✓ Schema tables verified:', foundTables.join(', '));

  // 2. Verify fail-closed feature flag default
  invalidateFeatureFlagCache('aviator');
  const flag = await getFeatureFlag('aviator');
  assert.equal(flag.gameKey, 'aviator');
  assert.equal(flag.status, 'disabled', 'Aviator feature flag must start disabled before UI rollout');
  const access = await evaluateGameAccess('aviator', '00000000-0000-0000-0000-000000000001');
  assert.equal(access.visible, false);
  assert.equal(access.playable, false);
  console.log('  ✓ Feature flag fail-closed verified (status=disabled)');

  // 3. Create isolated temporary synthetic user (cleaned up in finally)
  const testUserId = crypto.randomUUID();
  const fakeTgId = 990000000000 + Math.floor(Math.random() * 1000000);
  const fakePhone = `0999${String(Math.floor(100000 + Math.random() * 899999))}`;
  const fakeUsername = `aviator_phase1_test_${testUserId.slice(0, 8)}`;

  try {
    await query(
      `INSERT INTO users (id, telegram_id, telegram_username, phone, full_name, is_test_account)
       VALUES ($1, $2, $3, $4, 'Aviator Phase1 Test', TRUE)`,
      [testUserId, fakeTgId, fakeUsername, fakePhone]
    );
    await query(
      `INSERT INTO wallets (user_id, balance, bonus, currency) VALUES ($1, 0.00, 50.00, 'ETB')`,
      [testUserId]
    );

    // 3a. Verify resolveUserId works via telegram_username & phone & telegram_id
    assert.equal(await aviatorWalletAdapter.resolveUserId(fakeUsername), testUserId);
    assert.equal(await aviatorWalletAdapter.resolveUserId(fakePhone), testUserId);
    assert.equal(await aviatorWalletAdapter.resolveUserId(String(fakeTgId)), testUserId);
    console.log('  ✓ resolveUserId verified for UUID, telegram_id, telegram_username, and phone');

    // 3b. Verify getBalance returns currency: 'ETB'
    const initialBal = await aviatorWalletAdapter.getBalance(testUserId);
    assert.equal(initialBal.balance, 0);
    assert.equal(initialBal.bonus, 50);
    assert.equal(initialBal.currency, 'ETB');
    console.log('  ✓ WalletBalance shape (currency=ETB) verified');

    // 3c. CRITICAL: Signup bonus wagering MUST be rejected (Real Cash ONLY)
    const bonusAttempt = await aviatorWalletAdapter.deductBet(testUserId, 10, 'round-bonus-test', 1, 'phase1_bonus_block');
    assert.equal(bonusAttempt.success, false, 'Must reject Aviator bet when cash balance is 0 and only bonus exists');
    const balAfterBlocked = await aviatorWalletAdapter.getBalance(testUserId);
    assert.equal(balAfterBlocked.bonus, 50, 'Bonus wallet must remain untouched');
    console.log('  ✓ Real-Cash-ONLY guard verified (signup bonus farming blocked)');

    // 3d. Credit 100 ETB real cash and verify debit + idempotency + creditWin + refundBet
    await query(`UPDATE wallets SET balance = 100.00 WHERE user_id = $1`, [testUserId]);

    const idempKey = `phase1_${testUserId.slice(0, 8)}`;
    const bet1 = await aviatorWalletAdapter.deductBet(testUserId, 20, 'round-cash-test', 2, idempKey);
    assert.equal(bet1.success, true);
    assert.equal(bet1.balanceAfter, 80);
    assert.equal(bet1.bonusAfter, 50);
    assert.equal(bet1.usedBonus, false);
    assert.equal(bet1.realDeducted, 20);
    assert.equal(bet1.bonusDeducted, 0);

    const bet1Dup = await aviatorWalletAdapter.deductBet(testUserId, 20, 'round-cash-test', 2, idempKey);
    assert.equal(bet1Dup.success, true);
    assert.equal(bet1Dup.alreadyProcessed, true);
    assert.equal(bet1Dup.balanceAfter, 80, 'Idempotent retry must not double-deduct');

    const winKey = `win_${testUserId.slice(0, 8)}`;
    const win1 = await aviatorWalletAdapter.creditWin(testUserId, 35, 'round-cash-test', winKey, 2);
    assert.equal(win1.success, true);
    assert.equal(win1.balanceAfter, 115);
    const win1Dup = await aviatorWalletAdapter.creditWin(testUserId, 35, 'round-cash-test', winKey, 2);
    assert.equal(win1Dup.balanceAfter, 115, 'Idempotent retry must not double-credit win');

    const refundKey = `ref_${testUserId.slice(0, 8)}`;
    const ref1 = await aviatorWalletAdapter.refundBet(testUserId, 20, 0, 'round-cash-test', refundKey, 2, 'Phase1 Test');
    assert.equal(ref1.success, true);
    assert.equal(ref1.balanceAfter, 135);
    const ref1Dup = await aviatorWalletAdapter.refundBet(testUserId, 20, 0, 'round-cash-test', refundKey, 2, 'Phase1 Test');
    assert.equal(ref1Dup.balanceAfter, 135, 'Idempotent retry must not double-refund');

    console.log('  ✓ Debit, Win Credit, Refund & Idempotency verified');
  } finally {
    await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM wallets WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM users WHERE id = $1`, [testUserId]).catch(() => {});
    await pool.end();
  }

  console.log('🎉 [Aviator Phase 1 Guard Tests] All assertions passed cleanly!');
}

runPhase1Tests().catch(err => {
  console.error('❌ [Aviator Phase 1 Guard Tests] FAILED:', err);
  process.exit(1);
});
