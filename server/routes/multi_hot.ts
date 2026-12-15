import { Router, Response } from 'express';
import { query, withTransaction } from '../db.ts';
import { requireAuth, AuthenticatedRequest } from '../middleware/auth.ts';
import {
  MULTI_HOT_STAKES,
  MULTI_HOT_MAX_PAYOUT,
  MULTI_HOT_MAX_GAMBLE_STEPS,
  spinMultiHotOutcome,
  drawMultiHotGambleCard
} from '../game/multiHotMath.ts';

const router = Router();
let tableReady = false;

export async function ensureMultiHotTable(): Promise<void> {
  if (tableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS multi_hot_spins (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id),
      client_spin_id VARCHAR(64) NOT NULL,
      stake NUMERIC(12, 2) NOT NULL,
      multiplier INT NOT NULL,
      win_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      grid_json JSONB NOT NULL,
      winning_lines_json JSONB NOT NULL,
      gamble_steps INT NOT NULL DEFAULT 0,
      status VARCHAR(24) NOT NULL DEFAULT 'lost',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      settled_at TIMESTAMPTZ,
      UNIQUE (user_id, client_spin_id)
    )
  `);
  await query(`
    CREATE INDEX IF NOT EXISTS idx_multi_hot_user_created
    ON multi_hot_spins (user_id, created_at DESC)
  `);
  tableReady = true;
}

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * GET /api/multi-hot/state
 * Returns player's real ETB wallet balance, any uncollected pending win, and recent spins.
 */
router.get('/state', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await ensureMultiHotTable();
    const userId = req.user!.id;

    const [walletRes, pendingRes, recentRes, biggestRes] = await Promise.all([
      query(`SELECT balance, bonus FROM wallets WHERE user_id = $1 LIMIT 1`, [userId]),
      query(
        `SELECT id, client_spin_id, stake, multiplier, win_amount, grid_json, winning_lines_json, gamble_steps, created_at
         FROM multi_hot_spins
         WHERE user_id = $1 AND status = 'pending_collect'
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      ),
      query(
        `SELECT id, stake, multiplier, win_amount, grid_json, winning_lines_json, gamble_steps, status, created_at
         FROM multi_hot_spins
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 25`,
        [userId]
      ),
      query(
        `SELECT id, stake, multiplier, win_amount, grid_json, winning_lines_json, gamble_steps, status, created_at
         FROM multi_hot_spins
         WHERE user_id = $1 AND win_amount > 0
         ORDER BY win_amount DESC, created_at DESC
         LIMIT 15`,
        [userId]
      )
    ]);

    const w = walletRes.rows[0] || { balance: '0', bonus: '0' };
    const p = pendingRes.rows[0];
    const mapSpinRow = (r: any) => ({
      id: r.id,
      stake: parseFloat(r.stake),
      multiplier: r.multiplier,
      winAmount: parseFloat(r.win_amount),
      grid: r.grid_json,
      winningLines: r.winning_lines_json,
      gambleSteps: r.gamble_steps,
      status: r.status,
      createdAt: r.created_at
    });

    return res.json({
      success: true,
      balance: parseFloat(w.balance || '0'),
      bonus: parseFloat(w.bonus || '0'),
      pendingSpin: p
        ? {
            spinId: p.id,
            clientSpinId: p.client_spin_id,
            stake: parseFloat(p.stake),
            multiplier: p.multiplier,
            winAmount: parseFloat(p.win_amount),
            grid: p.grid_json,
            winningLines: p.winning_lines_json,
            gambleSteps: p.gamble_steps,
            createdAt: p.created_at
          }
        : null,
      recentSpins: recentRes.rows.map(mapSpinRow),
      biggestWins: biggestRes.rows.map(mapSpinRow)
    });
  } catch (err: any) {
    console.error('❌ [MultiHot State Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Multi Hot 5 state' });
  }
});

/**
 * POST /api/multi-hot/spin
 * Idempotent real-ETB spin using crypto.randomInt + FOR UPDATE wallet lock.
 */
router.post('/spin', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await ensureMultiHotTable();
    const userId = req.user!.id;
    const rawStake = Number(req.body?.stake);
    const clientSpinId = typeof req.body?.clientSpinId === 'string'
      ? req.body.clientSpinId.trim().slice(0, 64)
      : '';

    if (!clientSpinId || clientSpinId.length < 6) {
      return res.status(400).json({ success: false, error: 'Invalid spin request ID.' });
    }
    if (!Number.isFinite(rawStake) || !(MULTI_HOT_STAKES as readonly number[]).includes(rawStake)) {
      return res.status(400).json({ success: false, error: 'Invalid stake amount.' });
    }

    const result = await withTransaction(async (client) => {
      // 1. Lock player wallet
      let wRes = await client.query(
        `SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      if (wRes.rows.length === 0) {
        await client.query(
          `INSERT INTO wallets (user_id, balance, bonus, currency, updated_at)
           VALUES ($1, 0.00, 0.00, 'ETB', NOW())
           ON CONFLICT (user_id) DO NOTHING`,
          [userId]
        );
        wRes = await client.query(`SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
      }

      // 2. Idempotency check (retry protection on slow 3G/4G)
      const existingRes = await client.query(
        `SELECT id, stake, multiplier, win_amount, grid_json, winning_lines_json, status
         FROM multi_hot_spins
         WHERE user_id = $1 AND client_spin_id = $2
         LIMIT 1`,
        [userId, clientSpinId]
      );
      if (existingRes.rows.length > 0) {
        const ex = existingRes.rows[0];
        return {
          duplicate: true,
          spinId: ex.id,
          clientSpinId,
          stake: parseFloat(ex.stake),
          multiplier: ex.multiplier,
          winAmount: parseFloat(ex.win_amount),
          grid: ex.grid_json,
          winningLines: ex.winning_lines_json,
          status: ex.status,
          balance: parseFloat(wRes.rows[0].balance || '0')
        };
      }

      let currentBal = parseFloat(wRes.rows[0].balance || '0');

      // 3. Auto-collect any uncollected prior win atomically before new spin (matches slot UX)
      const pendingWinsRes = await client.query(
        `SELECT id, client_spin_id, win_amount
         FROM multi_hot_spins
         WHERE user_id = $1 AND status = 'pending_collect'
         FOR UPDATE`,
        [userId]
      );
      for (const pw of pendingWinsRes.rows) {
        const pwAmt = parseFloat(pw.win_amount || '0');
        if (pwAmt > 0) {
          currentBal = round2(currentBal + pwAmt);
          await client.query(
            `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2`,
            [currentBal, userId]
          );
          await client.query(
            `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
             VALUES ($1, 'win', $2, $3, $4, 'completed', 'Multi Hot 5', $5)`,
            [
              userId,
              pwAmt,
              currentBal,
              `MH5-WIN-${String(pw.id).slice(0, 18)}`,
              `Multi Hot 5 Auto-Collect Win (${pwAmt.toFixed(2)} ETB)`
            ]
          );
        }
        await client.query(
          `UPDATE multi_hot_spins SET status = 'collected', settled_at = NOW() WHERE id = $1`,
          [pw.id]
        );
      }

      // 4. Solvency check (Real Cash Only)
      if (currentBal < rawStake) {
        const err: any = new Error(`Insufficient balance (${currentBal.toFixed(2)} ETB) for ${rawStake.toFixed(2)} ETB stake.`);
        err.statusCode = 400;
        throw err;
      }

      // 5. Deduct stake atomically & log bet
      const balAfterBet = round2(currentBal - rawStake);
      await client.query(
        `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2`,
        [balAfterBet, userId]
      );

      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES ($1, 'bet', $2, $3, $4, 'completed', 'Multi Hot 5', $5)`,
        [
          userId,
          rawStake,
          balAfterBet,
          `MH5-BET-${clientSpinId.slice(0, 24)}`,
          `Multi Hot 5 Spin (${rawStake.toFixed(2)} ETB)`
        ]
      );

      // 6. Server-authoritative outcome
      const outcome = spinMultiHotOutcome(rawStake);
      const status = outcome.winAmount > 0 ? 'pending_collect' : 'lost';

      const spinIns = await client.query(
        `INSERT INTO multi_hot_spins (
           user_id, client_spin_id, stake, multiplier, win_amount,
           grid_json, winning_lines_json, status, settled_at
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
         RETURNING id`,
        [
          userId,
          clientSpinId,
          rawStake,
          outcome.multiplier,
          outcome.winAmount,
          JSON.stringify(outcome.grid),
          JSON.stringify(outcome.winningLines),
          status,
          outcome.winAmount > 0 ? null : new Date()
        ]
      );

      return {
        duplicate: false,
        spinId: spinIns.rows[0].id,
        clientSpinId,
        stake: rawStake,
        multiplier: outcome.multiplier,
        winAmount: outcome.winAmount,
        grid: outcome.grid,
        winningLines: outcome.winningLines,
        status,
        balance: balAfterBet
      };
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    if (err?.statusCode === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
    console.error('❌ [MultiHot Spin Error]:', err);
    return res.status(500).json({ success: false, error: 'Spin failed. Please retry.' });
  }
});

/**
 * POST /api/multi-hot/collect
 * Credits held win_amount from a pending_collect spin to player's real ETB wallet.
 */
router.post('/collect', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await ensureMultiHotTable();
    const userId = req.user!.id;
    const spinId = typeof req.body?.spinId === 'string' ? req.body.spinId.trim() : '';

    const result = await withTransaction(async (client) => {
      const spinRes = spinId
        ? await client.query(
            `SELECT id, win_amount, status FROM multi_hot_spins WHERE id = $1 AND user_id = $2 FOR UPDATE`,
            [spinId, userId]
          )
        : await client.query(
            `SELECT id, win_amount, status FROM multi_hot_spins WHERE user_id = $1 AND status = 'pending_collect' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [userId]
          );

      const wRes = await client.query(`SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
      let currentBal = parseFloat(wRes.rows[0]?.balance || '0');

      if (spinRes.rows.length === 0) {
        return { alreadyCollected: true, collectedAmount: 0, balance: currentBal };
      }

      const spin = spinRes.rows[0];
      const winAmt = parseFloat(spin.win_amount || '0');

      if (spin.status !== 'pending_collect' || winAmt <= 0) {
        return { alreadyCollected: true, collectedAmount: 0, balance: currentBal };
      }

      currentBal = round2(currentBal + winAmt);
      await client.query(
        `UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2`,
        [currentBal, userId]
      );
      await client.query(
        `UPDATE multi_hot_spins SET status = 'collected', settled_at = NOW() WHERE id = $1`,
        [spin.id]
      );
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES ($1, 'win', $2, $3, $4, 'completed', 'Multi Hot 5', $5)`,
        [
          userId,
          winAmt,
          currentBal,
          `MH5-WIN-${String(spin.id).slice(0, 18)}`,
          `Multi Hot 5 Win Payout (${winAmt.toFixed(2)} ETB)`
        ]
      );

      return { alreadyCollected: false, spinId: spin.id, collectedAmount: winAmt, balance: currentBal };
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    console.error('❌ [MultiHot Collect Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to collect win' });
  }
});

/**
 * POST /api/multi-hot/gamble
 * Server-authoritative 50/50 X2 Red/Black gamble on an uncollected win (capped at 5 steps & 50,000 ETB).
 */
router.post('/gamble', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    await ensureMultiHotTable();
    const userId = req.user!.id;
    const spinId = typeof req.body?.spinId === 'string' ? req.body.spinId.trim() : '';
    const color = req.body?.color === 'red' || req.body?.color === 'black' ? req.body.color : null;

    if (!spinId || !color) {
      return res.status(400).json({ success: false, error: 'Valid spinId and color (red/black) are required.' });
    }

    const result = await withTransaction(async (client) => {
      const spinRes = await client.query(
        `SELECT id, win_amount, gamble_steps, status
         FROM multi_hot_spins
         WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [spinId, userId]
      );
      if (spinRes.rows.length === 0) {
        const err: any = new Error('Spin not found.');
        err.statusCode = 404;
        throw err;
      }

      const spin = spinRes.rows[0];
      const currentWin = parseFloat(spin.win_amount || '0');
      const steps = Number(spin.gamble_steps || 0);

      if (spin.status !== 'pending_collect' || currentWin <= 0) {
        const err: any = new Error('No uncollected win available to gamble.');
        err.statusCode = 400;
        throw err;
      }
      if (steps >= MULTI_HOT_MAX_GAMBLE_STEPS || currentWin * 2 > MULTI_HOT_MAX_PAYOUT) {
        const err: any = new Error('Maximum gamble limit reached. Please collect your win!');
        err.statusCode = 400;
        throw err;
      }

      const card = drawMultiHotGambleCard(color);
      const nextSteps = steps + 1;

      if (card.won) {
        const doubled = round2(currentWin * 2);
        await client.query(
          `UPDATE multi_hot_spins SET win_amount = $1, gamble_steps = $2 WHERE id = $3`,
          [doubled, nextSteps, spin.id]
        );
        return {
          spinId: spin.id,
          card,
          won: true,
          winAmount: doubled,
          gambleSteps: nextSteps,
          status: 'pending_collect'
        };
      } else {
        await client.query(
          `UPDATE multi_hot_spins SET win_amount = 0, gamble_steps = $1, status = 'gamble_lost', settled_at = NOW() WHERE id = $2`,
          [nextSteps, spin.id]
        );
        return {
          spinId: spin.id,
          card,
          won: false,
          winAmount: 0,
          gambleSteps: nextSteps,
          status: 'gamble_lost'
        };
      }
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    if (err?.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    console.error('❌ [MultiHot Gamble Error]:', err);
    return res.status(500).json({ success: false, error: 'Gamble failed. Please retry.' });
  }
});

export default router;
