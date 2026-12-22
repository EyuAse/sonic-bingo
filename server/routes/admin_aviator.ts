/**
 * server/routes/admin_aviator.ts
 * Isolated Admin Backoffice endpoints for Aviator in Sonic Bingo.
 * Touches ZERO Bingo, Fast Keno, Wallet, or existing Admin routes.
 * Applies Sonic Bingo's realPlayerSql('u') exclusion across all KPIs and ledgers.
 */

import { Router, Response } from 'express';
import { query } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { aviatorEngine } from '../game/AviatorGameEngine.ts';
import { getFeatureFlag, updateFeatureFlag, FeatureFlagStatus } from '../services/featureFlags.ts';
import { realPlayerSql, resolveEatPeriodBounds } from '../utils/adminFilters.ts';

export const adminAviatorRouter = Router();

adminAviatorRouter.get('/overview', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const { startIso, endIso, label } = resolveEatPeriodBounds(period);

    const [betStatsRes, roundStatsRes, recentRoundsRes, flag] = await Promise.all([
      query<any>(
        `SELECT
           COUNT(DISTINCT b.user_id) AS unique_players,
           COUNT(DISTINCT b.user_id) FILTER (WHERE b.status = 'cashed_out') AS winning_players,
           COUNT(*) AS bets_count,
           COUNT(*) FILTER (WHERE b.status = 'cashed_out') AS cashed_out_count,
           COUNT(*) FILTER (WHERE b.status = 'lost') AS lost_count,
           COUNT(*) FILTER (WHERE b.status = 'active') AS active_count,
           COUNT(*) FILTER (WHERE b.is_bonus = FALSE) AS cash_bets,
           COUNT(*) FILTER (WHERE b.is_bonus = TRUE) AS bonus_bets,
           COALESCE(SUM(b.bet_amount) FILTER (WHERE b.status NOT IN ('cancelled', 'refunded')), 0) AS total_turnover,
           COALESCE(SUM(b.bet_amount) FILTER (WHERE b.is_bonus = FALSE AND b.status NOT IN ('cancelled', 'refunded')), 0) AS cash_turnover,
           COALESCE(SUM(b.bet_amount) FILTER (WHERE b.is_bonus = TRUE AND b.status NOT IN ('cancelled', 'refunded')), 0) AS bonus_turnover,
           COALESCE(SUM(b.payout_amount) FILTER (WHERE b.status = 'cashed_out'), 0) AS total_payouts,
           COALESCE(SUM(b.payout_amount) FILTER (WHERE b.status = 'cashed_out' AND b.is_bonus = FALSE), 0) AS cash_payouts,
           COALESCE(SUM(b.payout_amount) FILTER (WHERE b.status = 'cashed_out' AND b.is_bonus = TRUE), 0) AS bonus_payouts,
           COALESCE(AVG(b.cashout_multiplier) FILTER (WHERE b.status = 'cashed_out'), 0) AS avg_cashout_mult,
           COALESCE(MAX(b.cashout_multiplier) FILTER (WHERE b.status = 'cashed_out'), 0) AS max_cashout_mult,
           COALESCE(MAX(b.payout_amount) FILTER (WHERE b.status = 'cashed_out' AND b.is_bonus = FALSE), 0) AS max_single_win
         FROM aviator_bets b
         JOIN users u ON b.user_id = u.id
         WHERE b.created_at >= $1
           AND b.created_at <= $2
           AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query<any>(
        `SELECT
           COUNT(*) AS rounds_crashed,
           COALESCE(MAX(crash_point), 0) AS max_crash_point,
           COALESCE(AVG(crash_point), 0) AS avg_crash_point
         FROM aviator_rounds
         WHERE status = 'crashed'
           AND COALESCE(crashed_at, started_at) >= $1
           AND COALESCE(crashed_at, started_at) <= $2`,
        [startIso, endIso]
      ),
      query<any>(
        `SELECT
           r.round_number,
           r.status,
           r.crash_point,
           r.server_seed_hash,
           r.crashed_at,
           r.started_at,
           COALESCE((
             SELECT COUNT(*) FROM aviator_bets b
             JOIN users u ON b.user_id = u.id
             WHERE b.round_number = r.round_number
               AND b.status NOT IN ('cancelled', 'refunded')
               AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
               AND ${realPlayerSql('u')}
           ), 0) AS bets_count,
           COALESCE((
             SELECT COUNT(DISTINCT b.user_id) FROM aviator_bets b
             JOIN users u ON b.user_id = u.id
             WHERE b.round_number = r.round_number
               AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
               AND ${realPlayerSql('u')}
           ), 0) AS unique_players,
           COALESCE((
             SELECT SUM(b.bet_amount) FROM aviator_bets b
             JOIN users u ON b.user_id = u.id
             WHERE b.round_number = r.round_number
               AND b.is_bonus = FALSE
               AND b.status NOT IN ('cancelled', 'refunded')
               AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
               AND ${realPlayerSql('u')}
           ), 0) AS real_wagered,
           COALESCE((
             SELECT SUM(b.payout_amount) FROM aviator_bets b
             JOIN users u ON b.user_id = u.id
             WHERE b.round_number = r.round_number
               AND b.status = 'cashed_out'
               AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
               AND ${realPlayerSql('u')}
           ), 0) AS real_payout
         FROM aviator_rounds r
         WHERE r.status = 'crashed'
           AND COALESCE(r.crashed_at, r.started_at) >= $1
           AND COALESCE(r.crashed_at, r.started_at) <= $2
         ORDER BY r.round_number DESC
         LIMIT 10`,
        [startIso, endIso]
      ),
      getFeatureFlag('aviator')
    ]);

    const bRow = betStatsRes.rows[0] || {};
    const rRow = roundStatsRes.rows[0] || {};

    const totalTurnover = parseFloat(bRow.total_turnover || '0');
    const cashTurnover = parseFloat(bRow.cash_turnover || '0');
    const bonusTurnover = parseFloat(bRow.bonus_turnover || '0');
    const totalPayouts = parseFloat(bRow.total_payouts || '0');
    const cashPayouts = parseFloat(bRow.cash_payouts || '0');
    const bonusPayouts = parseFloat(bRow.bonus_payouts || '0');
    const netProfitLoss = Number((cashTurnover - totalPayouts).toFixed(2));
    const cashOnlyProfitLoss = Number((cashTurnover - cashPayouts).toFixed(2));
    const totalWithBonusProfitLoss = Number((totalTurnover - totalPayouts).toFixed(2));
    const actualRtpPercent = cashTurnover > 0 ? Number(((totalPayouts / cashTurnover) * 100).toFixed(2)) : 0;
    const holdPercent = cashTurnover > 0 ? Number(((netProfitLoss / cashTurnover) * 100).toFixed(2)) : 0;
    const settledBets = (parseInt(bRow.cashed_out_count || '0', 10) || 0) + (parseInt(bRow.lost_count || '0', 10) || 0);
    const cashoutRatePercent = settledBets > 0
      ? Number((((parseInt(bRow.cashed_out_count || '0', 10) || 0) / settledBets) * 100).toFixed(1))
      : 0;

    const recentRounds = recentRoundsRes.rows.map((r: any) => {
      const wagered = parseFloat(r.real_wagered || '0');
      const payout = parseFloat(r.real_payout || '0');
      return {
        roundNumber: parseInt(r.round_number, 10),
        status: r.status,
        crashPoint: parseFloat(r.crash_point || '1'),
        betsCount: parseInt(r.bets_count || '0', 10),
        uniquePlayers: parseInt(r.unique_players || '0', 10),
        totalWagered: wagered,
        totalPayout: payout,
        profitLoss: Number((wagered - payout).toFixed(2)),
        serverSeedHash: r.server_seed_hash || '',
        crashedAt: r.crashed_at || r.started_at
      };
    });

    return res.json({
      success: true,
      periodLabel: label,
      snapshot: aviatorEngine.getAdminLiveSnapshot(),
      featureFlag: flag,
      kpis: {
        uniquePlayersCount: parseInt(bRow.unique_players || '0', 10),
        winningPlayersCount: parseInt(bRow.winning_players || '0', 10),
        roundsSettled: parseInt(rRow.rounds_crashed || '0', 10),
        betsCount: parseInt(bRow.bets_count || '0', 10),
        cashedOutCount: parseInt(bRow.cashed_out_count || '0', 10),
        lostBetsCount: parseInt(bRow.lost_count || '0', 10),
        activeBetsCount: parseInt(bRow.active_count || '0', 10),
        cashBetsCount: parseInt(bRow.cash_bets || '0', 10),
        bonusBetsCount: parseInt(bRow.bonus_bets || '0', 10),
        cashTurnover,
        bonusTurnover,
        cashPayouts,
        bonusPayouts,
        totalTurnover,
        totalPayouts,
        netProfitLoss,
        cashOnlyProfitLoss,
        totalWithBonusProfitLoss,
        actualRtpPercent,
        holdPercent,
        cashoutRatePercent,
        avgCashoutMult: Number(parseFloat(bRow.avg_cashout_mult || '0').toFixed(2)),
        maxCashoutMult: Number(parseFloat(bRow.max_cashout_mult || '0').toFixed(2)),
        maxSingleWin: Number(parseFloat(bRow.max_single_win || '0').toFixed(2)),
        maxCrashPoint: Number(parseFloat(rRow.max_crash_point || '0').toFixed(2)),
        avgCrashPoint: Number(parseFloat(rRow.avg_crash_point || '0').toFixed(2))
      },
      recentRounds
    });
  } catch (err: any) {
    console.error('❌ [Admin Aviator Overview Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Aviator overview' });
  }
});

adminAviatorRouter.get('/rounds', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100);
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      whereClauses.push(`COALESCE(r.crashed_at, r.started_at) >= $${params.length - 1} AND COALESCE(r.crashed_at, r.started_at) <= $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      whereClauses.push(`(r.round_number::text ILIKE $${params.length} OR r.server_seed_hash ILIKE $${params.length})`);
    }
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countRes = await query<any>(`SELECT COUNT(*) AS total FROM aviator_rounds r ${whereSql}`, params);
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    const listParams = [...params, limit, offset];
    const roundsRes = await query<any>(
      `SELECT r.id, r.round_number, r.status, r.crash_point, r.server_seed_hash,
              CASE WHEN r.status = 'crashed' THEN r.server_seed ELSE NULL END AS server_seed,
              r.client_seed, r.nonce, r.started_at, r.crashed_at,
              COALESCE((
                SELECT COUNT(*) FROM aviator_bets b
                JOIN users u ON b.user_id = u.id
                WHERE b.round_number = r.round_number
                  AND b.status NOT IN ('cancelled', 'refunded')
                  AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
                  AND ${realPlayerSql('u')}
              ), 0) AS bets_count,
              COALESCE((
                SELECT COUNT(DISTINCT b.user_id) FROM aviator_bets b
                JOIN users u ON b.user_id = u.id
                WHERE b.round_number = r.round_number
                  AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
                  AND ${realPlayerSql('u')}
              ), 0) AS unique_players,
              COALESCE((
                SELECT SUM(b.bet_amount) FROM aviator_bets b
                JOIN users u ON b.user_id = u.id
                WHERE b.round_number = r.round_number
                  AND b.is_bonus = FALSE
                  AND b.status NOT IN ('cancelled', 'refunded')
                  AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
                  AND ${realPlayerSql('u')}
              ), 0) AS real_wagered,
              COALESCE((
                SELECT SUM(b.payout_amount) FROM aviator_bets b
                JOIN users u ON b.user_id = u.id
                WHERE b.round_number = r.round_number
                  AND b.status = 'cashed_out'
                  AND b.is_bonus = FALSE
                  AND (COALESCE(b.real_deducted, 0) + COALESCE(b.bonus_deducted, 0)) > 0
                  AND ${realPlayerSql('u')}
              ), 0) AS real_payout
       FROM aviator_rounds r
       ${whereSql}
       ORDER BY r.round_number DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const rounds = roundsRes.rows.map((r: any) => {
      const wagered = parseFloat(r.real_wagered || '0');
      const payout = parseFloat(r.real_payout || '0');
      return {
        id: r.id,
        roundNumber: parseInt(r.round_number, 10),
        status: r.status,
        crashPoint: parseFloat(r.crash_point || '1'),
        serverSeedHash: r.server_seed_hash,
        serverSeed: r.server_seed || '',
        clientSeed: r.client_seed,
        nonce: parseInt(r.nonce || '0', 10),
        betsCount: parseInt(r.bets_count || '0', 10),
        uniquePlayers: parseInt(r.unique_players || '0', 10),
        totalWagered: wagered,
        totalPayout: payout,
        profitLoss: Number((wagered - payout).toFixed(2)),
        startedAt: r.started_at,
        crashedAt: r.crashed_at
      };
    });

    return res.json({
      success: true,
      rounds,
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) }
    });
  } catch (err: any) {
    console.error('❌ [Admin Aviator Rounds Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Aviator rounds' });
  }
});

adminAviatorRouter.get('/bets', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : 'all';
    const funding = typeof req.query.funding === 'string' ? req.query.funding.trim() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const whereClauses: string[] = [realPlayerSql('u')];
    const params: any[] = [];

    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      whereClauses.push(`b.created_at >= $${params.length - 1} AND b.created_at <= $${params.length}`);
    }

    if (status && status !== 'all') {
      params.push(status);
      whereClauses.push(`b.status = $${params.length}`);
    }
    if (funding === 'cash') {
      whereClauses.push(`b.is_bonus = FALSE`);
    } else if (funding === 'bonus') {
      whereClauses.push(`b.is_bonus = TRUE`);
    }
    if (search) {
      params.push(`%${search}%`);
      whereClauses.push(
        `(b.round_number::text ILIKE $${params.length} OR COALESCE(u.phone, '') ILIKE $${params.length} OR COALESCE(u.telegram_id::text, '') ILIKE $${params.length} OR COALESCE(u.full_name, '') ILIKE $${params.length})`
      );
    }

    const whereSql = `WHERE ${whereClauses.join(' AND ')}`;
    const countRes = await query<any>(
      `SELECT COUNT(*) AS total FROM aviator_bets b JOIN users u ON b.user_id = u.id ${whereSql}`,
      params
    );
    const total = parseInt(countRes.rows[0]?.total || '0', 10);

    const listParams = [...params, limit, offset];
    const betsRes = await query<any>(
      `SELECT b.id, b.round_number, b.slot_index, b.user_id, b.bet_amount, b.auto_cashout,
              b.cashout_multiplier, b.payout_amount, b.is_bonus, b.status, b.created_at, b.cashed_out_at,
              r.crash_point, u.phone AS player_phone, u.telegram_id AS player_telegram_id, u.full_name AS player_name
       FROM aviator_bets b
       JOIN users u ON b.user_id = u.id
       LEFT JOIN aviator_rounds r ON r.id = b.round_id
       ${whereSql}
       ORDER BY b.created_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const bets = betsRes.rows.map((b: any) => ({
      id: b.id,
      roundNumber: parseInt(b.round_number, 10),
      slotIndex: parseInt(b.slot_index || '0', 10),
      userId: b.user_id,
      playerName: b.player_name || '',
      playerPhone: b.player_phone || '',
      playerTelegramId: b.player_telegram_id ? String(b.player_telegram_id) : '',
      betAmount: parseFloat(b.bet_amount || '0'),
      autoCashout: b.auto_cashout ? parseFloat(b.auto_cashout) : null,
      cashoutMultiplier: b.cashout_multiplier ? parseFloat(b.cashout_multiplier) : null,
      payoutAmount: parseFloat(b.payout_amount || '0'),
      crashPoint: b.crash_point ? parseFloat(b.crash_point) : null,
      isBonus: Boolean(b.is_bonus),
      status: b.status,
      createdAt: b.created_at,
      cashedOutAt: b.cashed_out_at
    }));

    return res.json({
      success: true,
      bets,
      pagination: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) }
    });
  } catch (err: any) {
    console.error('❌ [Admin Aviator Bets Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Aviator bets' });
  }
});

adminAviatorRouter.post('/toggle-pause', requireAdmin, (req: AuthenticatedRequest, res: Response) => {
  try {
    const requested = typeof req.body?.paused === 'boolean' ? req.body.paused : undefined;
    const isPaused = aviatorEngine.togglePause(requested);
    return res.json({ success: true, isPaused });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to toggle pause' });
  }
});

adminAviatorRouter.post('/feature-flag', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status, rolloutPercent, allowedUserIds, minBet, maxBet, maxPayoutPerTicket } = req.body || {};
    const validStatuses: FeatureFlagStatus[] = ['disabled', 'canary', 'enabled', 'maintenance'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid feature flag status' });
    }

    const updated = await updateFeatureFlag('aviator', {
      status,
      rolloutPercent: rolloutPercent !== undefined ? Number(rolloutPercent) : undefined,
      allowedUserIds: Array.isArray(allowedUserIds) ? allowedUserIds : undefined,
      minBet: minBet !== undefined ? Number(minBet) : undefined,
      maxBet: maxBet !== undefined ? Number(maxBet) : undefined,
      maxPayoutPerTicket: maxPayoutPerTicket !== undefined ? Number(maxPayoutPerTicket) : undefined
    });

    return res.json({ success: true, featureFlag: updated });
  } catch (err: any) {
    console.error('❌ [Admin Aviator FeatureFlag Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to update Aviator feature flag' });
  }
});
