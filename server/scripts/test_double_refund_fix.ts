import { query } from '../db.ts';
import { gameEngine as bingoEngine } from '../game/BingoGameEngine.ts';

async function runConcurrencyTest() {
  const suffix = Date.now().toString().slice(-6);
  const phone = `09777${suffix.slice(-5)}`;
  let userId: string | null = null;

  try {
    const uRes = await query(
      `INSERT INTO users (phone, full_name, role, is_bot) VALUES ($1, 'Race Test Player', 'player', false) RETURNING id`,
      [phone]
    );
    userId = uRes.rows[0].id;
    await query(`INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 500.00, 0.00)`, [userId]);
    await query(`INSERT INTO coin_wallets (user_id, balance, lifetime_earned) VALUES ($1, 0, 0)`, [userId]);

    // 1. Buy 4 cartelas in 100 Birr VIP Room (500 -> 100 ETB)
    const buyRes = await bingoEngine.handleBuyTicket(userId!, 'Race Test Player', 'room-100', [1, 2, 3, 4], 'sock-test', 100, true);
    if (!buyRes.success) throw new Error(`Buy failed: ${buyRes.error}`);
    console.log('✅ Step 1: Bought 4 cartelas in room-100 (500 -> 100 ETB)');

    // 2. Fire 5 simultaneous room transfers (room-100 -> room-10) at the exact same millisecond
    const transferResults = await Promise.all([
      bingoEngine.handleTransferTicketLobby(userId!, 'room-100', 'room-10', 'sock-1'),
      bingoEngine.handleTransferTicketLobby(userId!, 'room-100', 'room-10', 'sock-2'),
      bingoEngine.handleTransferTicketLobby(userId!, 'room-100', 'room-10', 'sock-3'),
      bingoEngine.handleTransferTicketLobby(userId!, 'room-100', 'room-10', 'sock-4'),
      bingoEngine.handleTransferTicketLobby(userId!, 'room-100', 'room-10', 'sock-5')
    ]);
    const transferSuccessCount = transferResults.filter(r => r.success).length;
    if (transferSuccessCount !== 1) {
      throw new Error(`Expected strictly 1 transfer success, got ${transferSuccessCount}: ${JSON.stringify(transferResults)}`);
    }

    const wAfterTransfer = await query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId]);
    const balAfterTransfer = parseFloat(wAfterTransfer.rows[0].balance);
    if (balAfterTransfer !== 460) {
      throw new Error(`Expected balance 460.00 after single transfer refund, got ${balAfterTransfer}`);
    }
    console.log('✅ Step 2: 5 concurrent room transfers -> strictly 1 succeeded, 4 blocked! Balance = 460.00 ETB');

    // 3. Fire 5 simultaneous ticket cancellations in room-10 at the exact same millisecond
    const cancelResults = await Promise.all([
      bingoEngine.handleCancelTicketLobby(userId!, 'room-10'),
      bingoEngine.handleCancelTicketLobby(userId!, 'room-10'),
      bingoEngine.handleCancelTicketLobby(userId!, 'room-10'),
      bingoEngine.handleCancelTicketLobby(userId!, 'room-10'),
      bingoEngine.handleCancelTicketLobby(userId!, 'room-10')
    ]);
    const cancelSuccessCount = cancelResults.filter(r => r.success).length;
    if (cancelSuccessCount !== 1) {
      throw new Error(`Expected strictly 1 cancel success, got ${cancelSuccessCount}: ${JSON.stringify(cancelResults)}`);
    }

    const wAfterCancel = await query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId]);
    const balAfterCancel = parseFloat(wAfterCancel.rows[0].balance);
    if (balAfterCancel !== 500) {
      throw new Error(`Expected balance 500.00 after single cancel refund, got ${balAfterCancel}`);
    }
    console.log('✅ Step 3: 5 concurrent ticket cancels -> strictly 1 succeeded, 4 blocked! Balance = 500.00 ETB');

    console.log('\n🎉 ALL CONCURRENCY DOUBLE-REFUND TESTS PASSED!');
  } finally {
    if (userId) {
      await query(`DELETE FROM coin_transactions WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM coin_wallets WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM wallets WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => {});
    }
  }
  process.exit(0);
}

runConcurrencyTest().catch((err) => {
  console.error('❌ Concurrency test failed:', err);
  process.exit(1);
});
