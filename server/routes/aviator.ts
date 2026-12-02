/**
 * server/routes/aviator.ts
 * Isolated HTTP REST Endpoints for Aviator (Neon Database Backed).
 */

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { query } from '../db.ts';
import {
  aviatorEngine,
  aviatorAvatarForUser,
  maskAviatorPlayerName
} from '../game/AviatorGameEngine.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { evaluateGameAccess } from '../services/featureFlags.ts';
import type { AuthUser } from '../middleware/auth.ts';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'lomi_bingo_super_secret_production_key_2026_et';

const CACHE_TTL_MS = 5000;
let prevBetsCache: { data: any; fetchedAt: number } | null = null;
const topBetsCache = new Map<string, { data: any; fetchedAt: number }>();

function getOptionalAuthUser(authHeader?: string): AuthUser | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(authHeader.slice(7).trim(), JWT_SECRET) as AuthUser;
  } catch {
    return null;
  }
}

router.get('/feature-flag', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    const decision = await evaluateGameAccess('aviator', authUser?.id || null, authUser?.telegramId || null);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.json({ success: true, ...decision });
  } catch (err: any) {
    console.error('⚠️ [API] Failed to evaluate Aviator feature flag:', err?.message || err);
    return res.json({
      success: true,
      visible: false,
      playable: false,
      status: 'disabled',
      minBet: 1,
      maxBet: 500,
      maxPayoutPerTicket: 20000
    });
  }
});

router.get('/state', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    let resolvedId: string | undefined;
    if (authUser?.id) {
      resolvedId = await aviatorWalletAdapter.resolveUserId(authUser.id).catch(() => authUser.id);
    }
    return res.json({ success: true, state: aviatorEngine.getPublicState(resolvedId) });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load Aviator state' });
  }
});

router.get('/history', (_req, res) => {
  return res.json({ success: true, history: aviatorEngine.getRecentHistory() });
});

router.get('/previous-bets', async (_req, res) => {
  try {
    const now = Date.now();
    if (prevBetsCache && now - prevBetsCache.fetchedAt < CACHE_TTL_MS) {
      return res.json(prevBetsCache.data);
    }

    const roundRes = await query<any>(
      `SELECT id, round_number, crash_point, total_bets_count, total_wagered, total_payout, crashed_at
       FROM aviator_rounds
       WHERE status = 'crashed' AND total_bets_count > 0
       ORDER BY round_number DESC
       LIMIT 1`
    );

    if (roundRes.rows.length === 0) {
      const payload = {
        success: true,
        roundNumber: null,
        crashPoint: null,
        totalBetsCount: 0,
        totalWin: 0,
        bets: []
      };
      prevBetsCache = { data: payload, fetchedAt: now };
      return res.json(payload);
    }

    const r = roundRes.rows[0];
    const betsRes = await query<any>(
      `SELECT b.id, b.user_id, b.slot_index, b.bet_amount, b.cashout_multiplier, b.payout_amount, b.status,
              COALESCE(
                NULLIF(NULLIF(NULLIF(TRIM(u.full_name), ''), 'Telegram User'), 'Player'),
                NULLIF(TRIM(u.telegram_username), ''),
                NULLIF(TRIM(u.phone), ''),
                u.telegram_id::text,
                b.user_id::text,
                'Player'
              ) AS player_identifier
       FROM aviator_bets b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.round_id = $1
         AND b.status NOT IN ('cancelled', 'refunded')
         AND COALESCE(u.is_test_account, FALSE) = FALSE
       ORDER BY b.bet_amount DESC
       LIMIT 40`,
      [r.id]
    );

    const bets = betsRes.rows.map((row: any) => ({
      id: row.id,
      av: aviatorAvatarForUser(String(row.user_id || row.id)),
      nm: maskAviatorPlayerName(String(row.player_identifier || 'Player')),
      bet: parseFloat(row.bet_amount || '0'),
      x: parseFloat(row.cashout_multiplier || '0'),
      win: parseFloat(row.payout_amount || '0'),
      slotIndex: Number(row.slot_index || 0)
    }));

    const payload = {
      success: true,
      roundNumber: Number(r.round_number),
      crashPoint: parseFloat(r.crash_point || '0'),
      totalBetsCount: Number(r.total_bets_count || bets.length),
      totalWin: parseFloat(r.total_payout || '0'),
      crashedAt: r.crashed_at,
      bets
    };
    prevBetsCache = { data: payload, fetchedAt: now };
    return res.json(payload);
  } catch (err: any) {
    console.error('❌ [API /aviator/previous-bets Error]:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Failed to load previous round bets' });
  }
});

router.get('/my-bets', async (req, res) => {
  try {
    const authUser = getOptionalAuthUser(req.headers.authorization);
    if (!authUser?.id) {
      return res.json({ success: true, bets: [], hasMore: false });
    }
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const resolvedId = await aviatorWalletAdapter.resolveUserId(authUser.id);
    const dbRes = await query<any>(
      `SELECT b.id, b.round_number, b.slot_index, b.bet_amount, b.auto_cashout, b.cashout_multiplier,
              b.payout_amount, b.status, b.created_at, b.cashed_out_at,
              r.crash_point, r.server_seed_hash, r.client_seed, r.nonce,
              CASE WHEN r.status = 'crashed' THEN r.server_seed ELSE NULL END AS server_seed
       FROM aviator_bets b
       LEFT JOIN aviator_rounds r ON r.id = b.round_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC
       LIMIT $2 OFFSET $3`,
      [resolvedId, limit + 1, offset]
    );
    const hasMore = dbRes.rows.length > limit;
    const bets = hasMore ? dbRes.rows.slice(0, limit) : dbRes.rows;
    return res.json({ success: true, bets, hasMore });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load Aviator bets' });
  }
});

router.get('/top-bets', async (req, res) => {
  try {
    const metric = String(req.query.metric || 'x');
    const period = String(req.query.period || 'day');
    const cacheKey = `${metric}:${period}`;
    const now = Date.now();
    const cached = topBetsCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return res.json(cached.data);
    }

    const interval = period === 'year' ? '365 days' : period === 'month' ? '30 days' : '1 day';

    if (metric === 'rounds') {
      const rRes = await query<any>(
        `SELECT round_number, crash_point, crashed_at
         FROM aviator_rounds
         WHERE status = 'crashed' AND crashed_at >= NOW() - $1::interval
         ORDER BY crash_point DESC
         LIMIT 20`,
        [interval]
      );
      const payload = { success: true, metric, period, rows: rRes.rows };
      topBetsCache.set(cacheKey, { data: payload, fetchedAt: now });
      return res.json(payload);
    }

    const orderCol = metric === 'win' ? 'b.payout_amount' : 'b.cashout_multiplier';
    const bRes = await query<any>(
      `SELECT b.id, b.user_id, b.bet_amount, b.cashout_multiplier, b.payout_amount, b.created_at,
              COALESCE(
                NULLIF(NULLIF(NULLIF(TRIM(u.full_name), ''), 'Telegram User'), 'Player'),
                NULLIF(TRIM(u.telegram_username), ''),
                NULLIF(TRIM(u.phone), ''),
                u.telegram_id::text,
                b.user_id::text,
                'Player'
              ) AS player_identifier
       FROM aviator_bets b
       LEFT JOIN users u ON u.id = b.user_id
       WHERE b.status = 'cashed_out'
         AND COALESCE(u.is_test_account, FALSE) = FALSE
         AND b.created_at >= NOW() - $1::interval
       ORDER BY ${orderCol} DESC NULLS LAST, b.created_at DESC
       LIMIT 20`,
      [interval]
    );
    const rows = bRes.rows.map((r: any) => ({
      ...r,
      player_name: maskAviatorPlayerName(String(r.player_identifier || 'Player'))
    }));
    const payload = { success: true, metric, period, rows };
    topBetsCache.set(cacheKey, { data: payload, fetchedAt: now });
    return res.json(payload);
  } catch (err: any) {
    console.error('❌ [API /aviator/top-bets Error]:', err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load top bets' });
  }
});

export default router;
