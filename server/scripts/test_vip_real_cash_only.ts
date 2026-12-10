import assert from 'node:assert/strict';
import { query } from '../db.ts';
import { gameEngine } from '../game/BingoGameEngine.ts';

async function main() {
  const suffix = Date.now().toString().slice(-6);
  const phone = `09555${suffix.slice(-5)}`;
  let userId: string | null = null;

  try {
    const uRes = await query(
      `INSERT INTO users (phone, full_name, role, is_bot) VALUES ($1, 'VIP Bonus Block Test', 'player', false) RETURNING id`,
      [phone]
    );
    userId = uRes.rows[0].id;
    // 0 cash, 500 bonus
    await query(`INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 0.00, 500.00)`, [userId]);

    // 1. Blocked in room-20, room-50, room-100 with 0 cash + 500 bonus
    for (const roomId of ['room-20', 'room-50', 'room-100']) {
      const res = await gameEngine.handleBuyTicket(userId!, 'VIP Bonus Block Test', roomId, [1], 'test-sock');
      assert.equal(res.success, false, `Expected ${roomId} to reject bonus-only user`);
      assert.ok(String(res.error).includes('require Real Cash'), `Unexpected error in ${roomId}: ${res.error}`);
    }
    console.log('✅ Test 1 Passed: Bonus-only user blocked in Rooms 20, 50 & 100');

    // 2. Allowed in room-10 with bonus
    const r10Res = await gameEngine.handleBuyTicket(userId!, 'VIP Bonus Block Test', 'room-10', [2], 'test-sock');
    assert.equal(r10Res.success, true, `Expected room-10 to allow bonus: ${r10Res.error}`);
    console.log('✅ Test 2 Passed: Bonus user allowed in Room 10');

    // 3. Transferring bonus-funded room-10 ticket to room-50 is blocked
    const trfRes = await gameEngine.handleTransferTicketLobby(userId!, 'room-10', 'room-50', 'test-sock');
    assert.equal(trfRes.success, false, 'Expected bonus-funded room-10 transfer to room-50 to be blocked');
    assert.ok(String(trfRes.error).includes('10 ETB Room'), `Unexpected transfer error: ${trfRes.error}`);
    console.log('✅ Test 3 Passed: Transferring bonus-funded ticket from Room 10 to Room 50 blocked');

    // Clean up room-10 in-memory ticket before wallet test 4
    gameEngine.getRoom('room-10').tickets.delete(userId!);

    // 4. Give 100 cash + 490 bonus -> buying 100 ETB in room-100 must deduct 100 cash and 0 bonus
    await query(`UPDATE wallets SET balance = 100.00, bonus = 490.00 WHERE user_id = $1`, [userId]);
    const r100Res = await gameEngine.handleBuyTicket(userId!, 'VIP Bonus Block Test', 'room-100', [3], 'test-sock');
    assert.equal(r100Res.success, true, `Expected room-100 to succeed with 100 cash: ${r100Res.error}`);

    const wAfter = await query(`SELECT balance, bonus FROM wallets WHERE user_id = $1`, [userId]);
    assert.equal(parseFloat(wAfter.rows[0].balance), 0, 'Cash balance must be 0.00 after 100 ETB Room 100 buy');
    assert.equal(parseFloat(wAfter.rows[0].bonus), 490, 'Bonus balance must remain untouched (490.00)');
    console.log('✅ Test 4 Passed: Room 100 deducted 100.00 cash and 0.00 bonus');

    gameEngine.getRoom('room-100').tickets.delete(userId!);
    console.log('\n🎉 ALL VIP REAL-CASH-ONLY TESTS PASSED!');
  } finally {
    if (userId) {
      await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM wallets WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => {});
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
