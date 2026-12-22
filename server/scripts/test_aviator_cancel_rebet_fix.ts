import assert from 'assert';
import crypto from 'crypto';
import { query } from '../db';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter';

async function main() {
  const testUserId = crypto.randomUUID();
  const testTgId = `99${Math.floor(10000000 + Math.random() * 89999999)}`;
  const roundId = crypto.randomUUID();
  const roundNumber = 999999;

  console.log('🧪 [Aviator Cancel->ReBet Fix Test] Starting...');

  try {
    // 1. Create isolated test user & wallet (1000.00 ETB)
    await query(
      `INSERT INTO users (id, telegram_id, full_name, role, status, is_test_account)
       VALUES ($1, $2, 'Aviator Fix Test', 'player', 'active', true)`,
      [testUserId, testTgId]
    );
    await query(
      `INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 1000.00, 0.00)`,
      [testUserId]
    );

    const shortId = testUserId.replace(/-/g, '').slice(0, 12);
    const key1 = `r${roundNumber}_u${shortId}_s0_a1`;
    const key2 = `r${roundNumber}_u${shortId}_s0_a2`;

    // 2. Bet #1: 500 ETB -> balance 500.00
    const bet1 = await aviatorWalletAdapter.deductBet(testUserId, 500, roundId, roundNumber, key1);
    assert.strictEqual(bet1.success, true, 'Bet #1 must succeed');
    assert.strictEqual(bet1.realDeducted, 500, 'Bet #1 must deduct 500 ETB');
    assert.strictEqual(bet1.balanceAfter, 500, 'Balance after Bet #1 must be 500 ETB');

    // 3. Cancel #1 -> refund 500 ETB -> balance 1000.00
    const ref1 = await aviatorWalletAdapter.refundBet(testUserId, 500, 0, roundId, bet1.referenceCode, roundNumber, 'Cancelled Before Takeoff');
    assert.strictEqual(ref1.success, true, 'Refund #1 must succeed');
    assert.strictEqual(ref1.balanceAfter, 1000, 'Balance after Refund #1 must be 1000 ETB');

    // 4. Duplicate key1 retry MUST be rejected (never success: true with realDeducted: 0)
    const dup = await aviatorWalletAdapter.deductBet(testUserId, 500, roundId, roundNumber, key1);
    assert.strictEqual(dup.success, false, 'Duplicate idempotencyKey after refund MUST be rejected');
    assert.strictEqual(dup.realDeducted, 0, 'Duplicate must not deduct');

    // 5. Re-Bet #2 with _a2 MUST deduct 500 ETB -> balance 500.00
    const bet2 = await aviatorWalletAdapter.deductBet(testUserId, 500, roundId, roundNumber, key2);
    assert.strictEqual(bet2.success, true, 'Re-Bet #2 with _a2 must succeed');
    assert.strictEqual(bet2.realDeducted, 500, 'Re-Bet #2 must deduct 500 ETB (never 0.00)');
    assert.strictEqual(bet2.balanceAfter, 500, 'Balance after Re-Bet #2 must be 500 ETB');

    console.log('✅ PASS: Duplicate key rejected & Cancel -> Re-Bet (_a2) deducted 500.00 ETB properly.');
  } finally {
    // Cleanup isolated test rows
    await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM wallets WHERE user_id = $1`, [testUserId]).catch(() => {});
    await query(`DELETE FROM users WHERE id = $1`, [testUserId]).catch(() => {});
  }

  process.exit(0);
}

main().catch(err => {
  console.error('❌ FAIL:', err);
  process.exit(1);
});
