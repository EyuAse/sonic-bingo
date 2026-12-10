import express from 'express';
import http from 'http';
import { query } from '../db.ts';
import walletRouter from '../routes/wallet.ts';
import { generateToken } from '../middleware/auth.ts';

async function runTests() {
  const suffix = Date.now().toString().slice(-6);
  const phone = `09666${suffix.slice(-5)}`;
  let userId: string | null = null;

  const app = express();
  app.use(express.json());
  app.use('/api/wallet', walletRouter);
  const server = http.createServer(app);

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}/api/wallet`;

    const uRes = await query(
      `INSERT INTO users (phone, full_name, role, is_bot) VALUES ($1, 'Zero Dep Test', 'player', false) RETURNING id`,
      [phone]
    );
    userId = uRes.rows[0].id;
    await query(`INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 500.00, 0.00)`, [userId]);

    const token = generateToken({ id: userId!, phone, fullName: 'Zero Dep Test', role: 'player' });
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // 1. Zero-deposit player tries to withdraw via /withdraw -> MUST be blocked with deposit gate message
    const wdRes1 = await fetch(`${baseUrl}/withdraw`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amount: 100, paymentMethod: 'Telebirr', accountPhone: phone })
    });
    const wdJson1: any = await wdRes1.json();
    if (wdRes1.status !== 400 || !String(wdJson1.error).includes('qualifying deposit')) {
      throw new Error(`Expected deposit gate block, got ${wdRes1.status}: ${JSON.stringify(wdJson1)}`);
    }
    console.log('✅ Test 1 Passed: Zero-deposit player blocked on /withdraw with bilingual deposit requirement');

    // 2. Zero-deposit player tries to withdraw via /withdraw-via-agent -> MUST ALSO be blocked
    const wdRes2 = await fetch(`${baseUrl}/withdraw-via-agent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ agentId: '00000000-0000-0000-0000-000000000001', amount: 100, payoutMethod: 'Telebirr', payoutAccount: phone })
    });
    const wdJson2: any = await wdRes2.json();
    if (wdRes2.status !== 400 || !String(wdJson2.error).includes('qualifying deposit')) {
      throw new Error(`Expected deposit gate block on agent withdrawal, got ${wdRes2.status}: ${JSON.stringify(wdJson2)}`);
    }
    console.log('✅ Test 2 Passed: Zero-deposit player blocked on /agents/request-withdrawal');

    // 3. After a 50 ETB real deposit, deposit gate passes (next check is 5-game requirement)
    await query(
      `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
       VALUES ($1, 'deposit', 50.00, 550.00, $2, 'completed', 'Telebirr', 'Test Deposit')`,
      [userId, `DEP-TEST-${suffix}`]
    );
    const wdRes3 = await fetch(`${baseUrl}/withdraw`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amount: 100, paymentMethod: 'Telebirr', accountPhone: phone })
    });
    const wdJson3: any = await wdRes3.json();
    if (!String(wdJson3.error).includes('complete at least 5 games')) {
      throw new Error(`Expected 5-game check after deposit, got ${wdRes3.status}: ${JSON.stringify(wdJson3)}`);
    }
    console.log('✅ Test 3 Passed: Deposited (>= 50 ETB) player clears deposit gate and proceeds to 5-game check');

    // 4. Player completes 5 small 2 ETB Keno games (10 ETB wagered < 50 ETB deposited) -> MUST be blocked by 1x turnover check
    const kRoundRes = await query(`SELECT id, round_number FROM keno_rounds ORDER BY round_number DESC LIMIT 1`);
    const sampleRoundId = kRoundRes.rows[0].id;
    const sampleRoundNum = parseInt(kRoundRes.rows[0].round_number, 10);
    for (let i = 1; i <= 5; i++) {
      await query(
        `INSERT INTO keno_tickets (round_id, round_number, user_id, selected_numbers, spot_count, bet_amount, is_bonus, hit_numbers, hit_count, multiplier, payout_amount, status)
         VALUES ($1, $2, $3, '{1,2}', 2, 2.00, false, '{}', 0, 0, 0, 'lost')`,
        [sampleRoundId, sampleRoundNum - i, userId]
      );
    }
    const wdRes4 = await fetch(`${baseUrl}/withdraw`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amount: 100, paymentMethod: 'Telebirr', accountPhone: phone })
    });
    const wdJson4: any = await wdRes4.json();
    if (wdRes4.status !== 400 || !String(wdJson4.error).includes('1x your deposited amount')) {
      throw new Error(`Expected 1x turnover block, got ${wdRes4.status}: ${JSON.stringify(wdJson4)}`);
    }
    console.log('✅ Test 4 Passed: Player with 5 games but only 10/50 ETB wagered is blocked by 1x deposit turnover check');

    // 5. Player wagers 40 ETB more (total 50/50 ETB) -> Now eligible!
    await query(
      `INSERT INTO keno_tickets (round_id, round_number, user_id, selected_numbers, spot_count, bet_amount, is_bonus, hit_numbers, hit_count, multiplier, payout_amount, status)
       VALUES ($1, $2, $3, '{1,2}', 2, 40.00, false, '{}', 0, 0, 0, 'lost')`,
      [sampleRoundId, sampleRoundNum - 6, userId]
    );
    const eligRes = await fetch(`${baseUrl}/withdrawal-eligibility`, { headers });
    const eligJson: any = await eligRes.json();
    if (!eligJson.eligible) {
      throw new Error(`Expected eligible after 50/50 ETB wagered, got: ${JSON.stringify(eligJson)}`);
    }
    console.log('✅ Test 5 Passed: Player becomes eligible after 50.00 / 50.00 ETB (1x turnover) wagered');

    console.log('\n🎉 ALL WITHDRAWAL DEPOSIT & 1x TURNOVER TESTS PASSED!');
  } finally {
    server.close();
    if (userId) {
      await query(`DELETE FROM keno_tickets WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM wallet_transactions WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM wallets WHERE user_id = $1`, [userId]).catch(() => {});
      await query(`DELETE FROM users WHERE id = $1`, [userId]).catch(() => {});
    }
  }
  process.exit(0);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
