import express from 'express';
import http from 'http';
import { query } from '../db.ts';
import walletRouter from '../routes/wallet.ts';
import { generateToken } from '../middleware/auth.ts';

async function runTests() {
  const suffix = Date.now().toString().slice(-6);
  const senderPhone = `09999${suffix.slice(-5)}`;
  const recipientPhone = `09888${suffix.slice(-5)}`;
  const senderUsername = `test_sender_${suffix}`;
  const recipientUsername = `test_recv_${suffix}`;

  let senderId: string | null = null;
  let recipientId: string | null = null;
  let pendingDepositId: string | null = null;

  const app = express();
  app.use(express.json());
  app.use('/api/wallet', walletRouter);
  const server = http.createServer(app);

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}/api/wallet`;

    // 1. Seed 2 temporary test users & wallets (sender: 100 real + 500 bonus, recipient: 0 real + 0 bonus)
    const sUser = await query(
      `INSERT INTO users (phone, full_name, telegram_username, role, is_bot)
       VALUES ($1, $2, $3, 'player', false) RETURNING id`,
      [senderPhone, 'Test Sender', senderUsername]
    );
    senderId = sUser.rows[0].id;
    await query(`INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 100.00, 500.00)`, [senderId]);

    const rUser = await query(
      `INSERT INTO users (phone, full_name, telegram_username, role, is_bot)
       VALUES ($1, $2, $3, 'player', false) RETURNING id`,
      [recipientPhone, 'Test Recipient', recipientUsername]
    );
    recipientId = rUser.rows[0].id;
    await query(`INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 0.00, 0.00)`, [recipientId]);

    const senderToken = generateToken({ id: senderId!, phone: senderPhone, fullName: 'Test Sender', role: 'player' });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${senderToken}` };

    // Test 1a: Searching by @username or name MUST return 0 users (phone-number-only enforcement)
    const usernameSearchRes = await fetch(`${baseUrl}/transfer/search-users?q=@${recipientUsername}`, { headers });
    const usernameSearchJson: any = await usernameSearchRes.json();
    if (!usernameSearchJson.success || usernameSearchJson.users.length !== 0) {
      throw new Error(`Expected username search to return 0 users, got: ${JSON.stringify(usernameSearchJson)}`);
    }
    const nameSearchRes = await fetch(`${baseUrl}/transfer/search-users?q=Test%20Recipient`, { headers });
    const nameSearchJson: any = await nameSearchRes.json();
    if (!nameSearchJson.success || nameSearchJson.users.length !== 0) {
      throw new Error(`Expected name search to return 0 users, got: ${JSON.stringify(nameSearchJson)}`);
    }

    // Test 1b: Searching by registered phone (09... and +2519...) returns recipient and excludes self
    const searchRes = await fetch(`${baseUrl}/transfer/search-users?q=${encodeURIComponent(recipientPhone)}`, { headers });
    const searchJson: any = await searchRes.json();
    if (!searchJson.success || searchJson.users.length !== 1 || searchJson.users[0].id !== recipientId) {
      throw new Error(`Phone search test failed: ${JSON.stringify(searchJson)}`);
    }
    const intlPhone = `+251${recipientPhone.slice(1)}`;
    const intlSearchRes = await fetch(`${baseUrl}/transfer/search-users?q=${encodeURIComponent(intlPhone)}`, { headers });
    const intlSearchJson: any = await intlSearchRes.json();
    if (!intlSearchJson.success || intlSearchJson.users.length !== 1 || intlSearchJson.users[0].id !== recipientId) {
      throw new Error(`Intl (+251) phone search failed: ${JSON.stringify(intlSearchJson)}`);
    }
    const selfSearchRes = await fetch(`${baseUrl}/transfer/search-users?q=${encodeURIComponent(senderPhone)}`, { headers });
    const selfSearchJson: any = await selfSearchRes.json();
    if (selfSearchJson.users.some((u: any) => u.id === senderId)) {
      throw new Error('Self search should exclude sender!');
    }
    console.log('✅ Test 1 Passed: Transfer search strictly enforces registered phone numbers & blocks username/name');

    // Test 2: Self-transfer rejected
    const selfTx = await fetch(`${baseUrl}/transfer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientId: senderId, amount: 20 })
    });
    if (selfTx.status !== 400) throw new Error(`Expected 400 on self-transfer, got ${selfTx.status}`);
    console.log('✅ Test 2 Passed: Self-transfer rejected (400)');

    // Test 3: Unregistered recipient rejected
    const badTx = await fetch(`${baseUrl}/transfer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientId: '00000000-0000-0000-0000-000000000000', amount: 20 })
    });
    if (badTx.status !== 400) throw new Error(`Expected 400 on unregistered recipient, got ${badTx.status}`);
    console.log('✅ Test 3 Passed: Unregistered recipient rejected (400)');

    // Test 4: Insufficient real_balance (150 > 100 real, even though sender has 500 bonus) rejected
    const overTx = await fetch(`${baseUrl}/transfer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientId, amount: 150 })
    });
    if (overTx.status !== 400) throw new Error(`Expected 400 when exceeding real_balance, got ${overTx.status}`);
    console.log('✅ Test 4 Passed: Bonus-only / insufficient real_balance rejected (400)');

    // Test 5: Valid transfer debits sender real_balance and credits recipient non-withdrawable bonus
    const okTx = await fetch(`${baseUrl}/transfer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipientId, amount: 40 })
    });
    const okJson: any = await okTx.json();
    if (!okTx.ok || !okJson.success) {
      throw new Error(`Valid transfer failed: ${JSON.stringify(okJson)}`);
    }
    const sWal = await query(`SELECT balance, bonus FROM wallets WHERE user_id = $1`, [senderId]);
    const rWal = await query(`SELECT balance, bonus FROM wallets WHERE user_id = $1`, [recipientId]);
    if (parseFloat(sWal.rows[0].balance) !== 60 || parseFloat(sWal.rows[0].bonus) !== 500) {
      throw new Error(`Unexpected sender wallet: ${JSON.stringify(sWal.rows[0])}`);
    }
    if (parseFloat(rWal.rows[0].balance) !== 0 || parseFloat(rWal.rows[0].bonus) !== 40) {
      throw new Error(`Unexpected recipient wallet (must credit bonus, not balance): ${JSON.stringify(rWal.rows[0])}`);
    }
    console.log('✅ Test 5 Passed: Valid transfer debited sender real_balance (100->60) & credited recipient bonus (0->40, cash=0)');

    // Test 6: Pending Deposit Lock returns 409 when a pending deposit already exists
    const agentRes = await query(`SELECT id FROM agent_profiles WHERE status = 'active' AND telebirr_phone IS NOT NULL LIMIT 1`);
    if (agentRes.rows.length > 0) {
      const agId = agentRes.rows[0].id;
      const depIns = await query(
        `INSERT INTO agent_deposit_requests (player_id, agent_id, amount, payment_method, player_phone, transaction_code, status)
         VALUES ($1, $2, 100, 'Telebirr', $3, $4, 'pending') RETURNING id`,
        [senderId, agId, senderPhone, `TESTREF${suffix}`]
      );
      pendingDepositId = depIns.rows[0].id;

      const dupDep = await fetch(`${baseUrl}/deposit-via-agent`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          agentId: agId,
          amount: 100,
          paymentMethod: 'Telebirr',
          playerPhone: senderPhone,
          transactionCode: `TESTREF2_${suffix}`
        })
      });
      const dupJson: any = await dupDep.json();
      if (dupDep.status !== 409 || dupJson.code !== 'PENDING_DEPOSIT_EXISTS') {
        throw new Error(`Expected 409 PENDING_DEPOSIT_EXISTS, got ${dupDep.status}: ${JSON.stringify(dupJson)}`);
      }
      console.log('✅ Test 6 Passed: Duplicate deposit blocked (409 PENDING_DEPOSIT_EXISTS) while pending exists');
    }

    console.log('\n🎉 ALL PHASE 4 TESTS PASSED!');
  } finally {
    server.close();
    if (pendingDepositId) {
      await query(`DELETE FROM agent_deposit_requests WHERE id = $1`, [pendingDepositId]).catch(() => {});
    }
    if (senderId || recipientId) {
      const ids = [senderId, recipientId].filter(Boolean);
      await query(`DELETE FROM fund_transfers WHERE sender_id = ANY($1) OR recipient_id = ANY($1)`, [ids]).catch(() => {});
      await query(`DELETE FROM wallet_transactions WHERE user_id = ANY($1)`, [ids]).catch(() => {});
      await query(`DELETE FROM wallets WHERE user_id = ANY($1)`, [ids]).catch(() => {});
      await query(`DELETE FROM users WHERE id = ANY($1)`, [ids]).catch(() => {});
    }
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
