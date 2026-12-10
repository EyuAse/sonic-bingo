import { Router, Response } from 'express';
import { query } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { kenoEngine } from '../game/KenoGameEngine.ts';
import { realPlayerSql, resolveEatPeriodBounds } from '../utils/adminFilters.ts';

export const adminKenoRouter = Router();

/**
 * GET /api/admin/keno/overview?period=today|yesterday|week|month|all
 * Executive Keno Dashboard telemetry: live round snapshot, unique players, turnover, payouts, and House Profit/Loss.
 */
adminKenoRouter.get('/overview', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const { startIso, endIso, label } = resolveEatPeriodBounds(period);

    const [ticketStatsRes, roundsCountRes, recentRoundsRes] = await Promise.all([
      query(
        `SELECT
           COUNT(DISTINCT kt.user_id) as unique_players,
           COUNT(DISTINCT kt.user_id) FILTER (WHERE kt.status = 'won') as winning_players,
           COUNT(*) as tickets_count,
           COUNT(*) FILTER (WHERE kt.status = 'won') as won_count,
           COUNT(*) FILTER (WHERE kt.status = 'lost') as lost_count,
           COUNT(*) FILTER (WHERE kt.status = 'active') as active_count,
           COUNT(*) FILTER (WHERE kt.is_bonus = FALSE) as cash_tickets,
           COUNT(*) FILTER (WHERE kt.is_bonus = TRUE) as bonus_tickets,
           COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.status NOT IN ('cancelled', 'refunded')), 0) as total_turnover,
           COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.is_bonus = FALSE AND kt.status NOT IN ('cancelled', 'refunded')), 0) as cash_turnover,
           COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.is_bonus = TRUE AND kt.status NOT IN ('cancelled', 'refunded')), 0) as bonus_turnover,
           COALESCE(SUM(kt.payout_amount) FILTER (WHERE kt.status = 'won'), 0) as total_payouts,
           COALESCE(SUM(kt.payout_amount) FILTER (WHERE kt.is_bonus = FALSE AND kt.status = 'won'), 0) as cash_payouts,
           COALESCE(SUM(kt.payout_amount) FILTER (WHERE kt.is_bonus = TRUE AND kt.status = 'won'), 0) as bonus_payouts
         FROM keno_tickets kt
         JOIN users u ON kt.user_id = u.id
         WHERE kt.created_at >= $1 AND kt.created_at <= $2
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query(
        `SELECT COUNT(*) as rounds_settled
         FROM keno_rounds
         WHERE status = 'settled'
           AND COALESCE(settled_at, started_at) >= $1
           AND COALESCE(settled_at, started_at) <= $2`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           r.round_number,
           r.status,
           r.server_seed_hash,
           r.settled_at,
           r.started_at,
           COALESCE((
             SELECT COUNT(*) FROM keno_tickets t
             JOIN users u ON t.user_id = u.id
             WHERE t.round_number = r.round_number
               AND t.status NOT IN ('cancelled', 'refunded')
               AND ${realPlayerSql('u')}
           ), 0) as real_tickets_count,
           COALESCE((
             SELECT COUNT(DISTINCT t.user_id) FROM keno_tickets t
             JOIN users u ON t.user_id = u.id
             WHERE t.round_number = r.round_number
               AND ${realPlayerSql('u')}
           ), 0) as unique_players,
           COALESCE((
             SELECT SUM(t.bet_amount) FROM keno_tickets t
             JOIN users u ON t.user_id = u.id
             WHERE t.round_number = r.round_number
               AND t.is_bonus = FALSE
               AND t.status NOT IN ('cancelled', 'refunded')
               AND ${realPlayerSql('u')}
           ), 0) as real_wagered,
           COALESCE((
             SELECT SUM(t.payout_amount) FROM keno_tickets t
             JOIN users u ON t.user_id = u.id
             WHERE t.round_number = r.round_number
               AND t.status = 'won'
               AND ${realPlayerSql('u')}
           ), 0) as real_payout
         FROM keno_rounds r
         WHERE r.status = 'settled'
           AND COALESCE(r.settled_at, r.started_at) >= $1
           AND COALESCE(r.settled_at, r.started_at) <= $2
         ORDER BY r.round_number DESC
         LIMIT 10`,
        [startIso, endIso]
      )
    ]);

    const tRow = ticketStatsRes.rows[0] || {};
    const totalTurnover = parseFloat(tRow.total_turnover || '0');
    const cashTurnover = parseFloat(tRow.cash_turnover || '0');
    const bonusTurnover = parseFloat(tRow.bonus_turnover || '0');
    const totalPayouts = parseFloat(tRow.total_payouts || '0');
    const cashPayouts = parseFloat(tRow.cash_payouts || '0');
    const bonusPayouts = parseFloat(tRow.bonus_payouts || '0');
    const netProfitLoss = Number((cashTurnover - totalPayouts).toFixed(2));
    const cashOnlyProfitLoss = Number((cashTurnover - cashPayouts).toFixed(2));
    const totalWithBonusProfitLoss = Number((totalTurnover - totalPayouts).toFixed(2));
    const actualRtpPercent = cashTurnover > 0 ? Number(((totalPayouts / cashTurnover) * 100).toFixed(1)) : 0;
    const holdPercent = cashTurnover > 0 ? Number(((netProfitLoss / cashTurnover) * 100).toFixed(1)) : 0;

    const recentRounds = recentRoundsRes.rows.map(r => {
      const wagered = parseFloat(r.real_wagered || '0');
      const payout = parseFloat(r.real_payout || '0');
      return {
        roundNumber: parseInt(r.round_number, 10),
        status: r.status,
        ticketsCount: parseInt(r.real_tickets_count || '0', 10),
        uniquePlayers: parseInt(r.unique_players || '0', 10),
        totalWagered: wagered,
        totalPayout: payout,
        profitLoss: Number((wagered - payout).toFixed(2)),
        serverSeedHash: r.server_seed_hash || '',
        settledAt: r.settled_at || r.started_at
      };
    });

    return res.json({
      success: true,
      periodLabel: label,
      snapshot: kenoEngine.getAdminLiveSnapshot(),
      kpis: {
        uniquePlayersCount: parseInt(tRow.unique_players || '0', 10),
        winningPlayersCount: parseInt(tRow.winning_players || '0', 10),
        roundsSettled: parseInt(roundsCountRes.rows[0]?.rounds_settled || '0', 10),
        ticketsCount: parseInt(tRow.tickets_count || '0', 10),
        wonTicketsCount: parseInt(tRow.won_count || '0', 10),
        lostTicketsCount: parseInt(tRow.lost_count || '0', 10),
        activeTicketsCount: parseInt(tRow.active_count || '0', 10),
        cashTicketsCount: parseInt(tRow.cash_tickets || '0', 10),
        bonusTicketsCount: parseInt(tRow.bonus_tickets || '0', 10),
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
        holdPercent
      },
      recentRounds
    });
  } catch (err: any) {
    console.error('❌ [Admin Keno Overview Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Keno overview' });
  }
});

/**
 * GET /api/admin/keno/rounds?page=1&limit=20&search=
 */
adminKenoRouter.get('/rounds', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100);
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().replace(/^#/, '') : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const conditions: string[] = [];
    const params: any[] = [];
    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      conditions.push(`COALESCE(r.settled_at, r.started_at) >= $${params.length - 1} AND COALESCE(r.settled_at, r.started_at) <= $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(r.round_number::text ILIKE $${idx} OR r.server_seed_hash ILIKE $${idx})`);
    }
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      query(`SELECT COUNT(*) as total FROM keno_rounds r ${whereSql}`, params),
      query(
        `SELECT
           r.id,
           r.round_number,
           r.status,
           r.drawn_numbers,
           r.total_bets_count,
           r.total_wagered,
           r.total_payout,
           r.server_seed_hash,
           r.started_at,
           r.settled_at,
           COALESCE((SELECT COUNT(DISTINCT t.user_id) FROM keno_tickets t WHERE t.round_number = r.round_number), 0) as unique_players
         FROM keno_rounds r
         ${whereSql}
         ORDER BY r.round_number DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);
    const rounds = rowsRes.rows.map(r => {
      const wagered = parseFloat(r.total_wagered || '0');
      const payout = parseFloat(r.total_payout || '0');
      return {
        id: r.id,
        roundNumber: parseInt(r.round_number, 10),
        status: r.status,
        drawnNumbers: Array.isArray(r.drawn_numbers) ? r.drawn_numbers : [],
        ticketsCount: parseInt(r.total_bets_count || '0', 10),
        uniquePlayers: parseInt(r.unique_players || '0', 10),
        totalWagered: wagered,
        totalPayout: payout,
        profitLoss: Number((wagered - payout).toFixed(2)),
        serverSeedHash: r.server_seed_hash || '',
        startedAt: r.started_at,
        settledAt: r.settled_at
      };
    });

    return res.json({
      success: true,
      rounds,
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin Keno Rounds Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch Keno rounds' });
  }
});

/**
 * GET /api/admin/keno/tickets?page=1&limit=25&status=all|won|lost|active&funding=all|cash|bonus&search=
 */
adminKenoRouter.get('/tickets', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const funding = typeof req.query.funding === 'string' ? req.query.funding : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().replace(/^#/, '') : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const conditions: string[] = [];
    const params: any[] = [];

    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      conditions.push(`t.created_at >= $${params.length - 1} AND t.created_at <= $${params.length}`);
    }

    if (status === 'won' || status === 'lost' || status === 'active') {
      params.push(status);
      conditions.push(`t.status = $${params.length}`);
    }

    if (funding === 'cash') {
      conditions.push(`t.is_bonus = FALSE`);
    } else if (funding === 'bonus') {
      conditions.push(`t.is_bonus = TRUE`);
    }

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(t.round_number::text ILIKE $${idx} OR COALESCE(u.full_name, '') ILIKE $${idx} OR COALESCE(u.phone, '') ILIKE $${idx} OR COALESCE(u.telegram_username, '') ILIKE $${idx} OR COALESCE(u.public_id::text, '') ILIKE $${idx})`
      );
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      query(
        `SELECT COUNT(*) as total
         FROM keno_tickets t
         LEFT JOIN users u ON t.user_id = u.id
         ${whereSql}`,
        params
      ),
      query(
        `SELECT
           t.id,
           t.round_number,
           t.user_id,
           t.selected_numbers,
           t.spot_count,
           t.bet_amount,
           t.is_bonus,
           t.hit_numbers,
           t.hit_count,
           t.multiplier,
           t.payout_amount,
           t.status,
           t.created_at,
           u.full_name,
           u.phone,
           u.telegram_username,
           u.public_id
         FROM keno_tickets t
         LEFT JOIN users u ON t.user_id = u.id
         ${whereSql}
         ORDER BY t.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);
    const tickets = rowsRes.rows.map(t => {
      const stake = parseFloat(t.bet_amount || '0');
      const payout = parseFloat(t.payout_amount || '0');
      return {
        id: t.id,
        roundNumber: parseInt(t.round_number, 10),
        userId: t.user_id,
        playerName: t.full_name || 'Anonymous',
        playerPhone: t.phone || (t.telegram_username ? `@${t.telegram_username}` : (t.public_id ? `ID:${t.public_id}` : '')),
        selectedNumbers: Array.isArray(t.selected_numbers) ? t.selected_numbers : [],
        spotCount: parseInt(t.spot_count || '0', 10),
        betAmount: stake,
        isBonus: Boolean(t.is_bonus),
        hitNumbers: Array.isArray(t.hit_numbers) ? t.hit_numbers : [],
        hitCount: parseInt(t.hit_count || '0', 10),
        multiplier: parseFloat(t.multiplier || '0'),
        payoutAmount: payout,
        houseNet: Number((stake - payout).toFixed(2)),
        status: t.status,
        createdAt: t.created_at
      };
    });

    return res.json({
      success: true,
      tickets,
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin Keno Tickets Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch Keno tickets' });
  }
});

/**
 * POST /api/admin/keno/toggle-pause
 * Emergency pause/resume control for Fast Keno ticket acceptance.
 */
adminKenoRouter.post('/toggle-pause', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  const requestedPaused = typeof req.body?.paused === 'boolean'
    ? req.body.paused
    : !kenoEngine.isMaintenancePaused;

  if (requestedPaused) {
    kenoEngine.pauseMaintenance();
  } else {
    kenoEngine.resumeMaintenance();
  }

  return res.json({
    success: true,
    snapshot: kenoEngine.getAdminLiveSnapshot()
  });
});
