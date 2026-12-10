import { Router, Response } from 'express';
import { query } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { gameEngine } from '../game/BingoGameEngine.ts';
import { realPlayerSql, resolveEatPeriodBounds } from '../utils/adminFilters.ts';

export const adminBingoRouter = Router();

/**
 * GET /api/admin/bingo/overview?period=today|yesterday|week|month|all
 * Read-only Bingo Dashboard telemetry: live 4-room snapshot, rounds, cartelas, turnover, payouts & house fee.
 */
adminBingoRouter.get('/overview', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const { startIso, endIso, label } = resolveEatPeriodBounds(period);

    const [ticketStatsRes, realWinRes, playedRes, realJackpotRes, roundStatsRes, recentRoundsRes] = await Promise.all([
      query(
        `SELECT
           COUNT(DISTINCT gt.user_id) as unique_players,
           COUNT(DISTINCT gt.user_id) FILTER (WHERE gt.status = 'won') as winning_players,
           COUNT(*) as tickets_count,
           COUNT(*) FILTER (WHERE gt.status = 'won') as won_count,
           COUNT(*) FILTER (WHERE gt.status = 'lost') as lost_count,
           COUNT(*) FILTER (WHERE gt.status = 'active') as active_count,
           COALESCE(SUM(gt.cash_amount) FILTER (WHERE gt.status NOT IN ('cancelled', 'refunded')), 0) as real_turnover,
           COALESCE(SUM(gt.bonus_amount) FILTER (WHERE gt.status NOT IN ('cancelled', 'refunded')), 0) as bonus_turnover,
           COALESCE(SUM(
             CASE WHEN gt.status NOT IN ('cancelled', 'refunded') AND COALESCE(gr.platform_fee, 0) > 0
               THEN ROUND(gt.cash_amount * 0.20, 2)
               ELSE 0
             END
           ), 0) as real_platform_fee,
           COALESCE(SUM(
             CASE WHEN gt.status NOT IN ('cancelled', 'refunded') AND COALESCE(gr.jackpot_fee, 0) > 0
               THEN ROUND(gt.cash_amount * 0.024, 2)
               ELSE 0
             END
           ), 0) as real_jackpot_fee,
           COALESCE(SUM(gt.cash_amount) FILTER (
             WHERE gt.status NOT IN ('cancelled', 'refunded')
               AND gr.phase IN ('winner', 'ended')
               AND jsonb_array_length(COALESCE(gr.winner_user_ids, '[]'::jsonb)) = 0
           ), 0) as bot_won_real_cash,
           COALESCE(SUM(
             CASE WHEN gt.status NOT IN ('cancelled', 'refunded')
               AND COALESCE(gr.platform_fee, 0) > 0
               AND gr.phase IN ('winner', 'ended')
               AND jsonb_array_length(COALESCE(gr.winner_user_ids, '[]'::jsonb)) = 0
               THEN ROUND(gt.cash_amount * 0.20, 2)
               ELSE 0
             END
           ), 0) as bot_won_real_fee
         FROM game_tickets gt
         JOIN users u ON gt.user_id = u.id
         LEFT JOIN game_rounds gr ON gt.round_id = gr.id
         WHERE gt.created_at >= $1 AND gt.created_at <= $2
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           COALESCE(SUM(wt.amount) FILTER (WHERE wt.type = 'win' AND (wt.reference_code LIKE 'WIN-ARENA-%' OR (wt.description ILIKE '%Bingo%' AND wt.description NOT ILIKE '%Keno%'))), 0) as real_payouts,
           COALESCE(SUM(wt.amount) FILTER (WHERE wt.type = 'bet' AND (wt.description ILIKE '%Birr Room%' OR wt.description ILIKE '%Cartela%' OR wt.description ILIKE '%Bingo%') AND wt.description NOT ILIKE '%Keno%' AND wt.description NOT ILIKE '%Aviator%'), 0) as wallet_bingo_bets,
           COALESCE(SUM(wt.amount) FILTER (WHERE wt.type = 'refund' AND (wt.description ILIKE '%cartela%' OR wt.description ILIKE '%Birr Room%' OR wt.description ILIKE '%Bingo%') AND wt.description NOT LIKE 'Fast Keno%' AND wt.description NOT LIKE 'Withdrawal Refund%' AND wt.description NOT ILIKE '%Aviator%'), 0) as bingo_refunds
         FROM wallet_transactions wt
         JOIN users u ON wt.user_id = u.id
         WHERE wt.created_at >= $1 AND wt.created_at <= $2
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query(
        `SELECT COALESCE(SUM(gt.bet_amount) FILTER (WHERE gt.status NOT IN ('cancelled', 'refunded')), 0) as played_total
         FROM game_tickets gt
         JOIN users u ON gt.user_id = u.id
         WHERE gt.created_at >= $1 AND gt.created_at <= $2
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           COALESCE(SUM(jw.amount), 0) as real_jackpot_payouts,
           COUNT(*) as real_jackpot_hits
         FROM jackpot_winners jw
         JOIN users u ON jw.user_id = u.id
         WHERE jw.won_at >= $1 AND jw.won_at <= $2
           AND ${realPlayerSql('u')}`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           COUNT(*) as total_rounds,
           COUNT(*) FILTER (WHERE phase IN ('winner', 'ended')) as completed_rounds,
           COUNT(*) FILTER (WHERE phase IN ('winner', 'ended') AND jsonb_array_length(COALESCE(winner_user_ids, '[]'::jsonb)) = 0) as bot_won_rounds,
           COUNT(*) FILTER (WHERE phase IN ('winner', 'ended') AND jsonb_array_length(COALESCE(winner_user_ids, '[]'::jsonb)) > 0) as real_won_rounds,
           COALESCE(SUM(total_pot), 0) as display_pot_volume
         FROM game_rounds
         WHERE created_at >= $1 AND created_at <= $2`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           gr.id,
           gr.room_id,
           gr.round_number,
           gr.phase,
           gr.total_pot,
           gr.platform_fee,
           gr.winner_payout,
           gr.winner_names,
           gr.winner_user_ids,
           gr.winner_cartelas,
           jsonb_array_length(COALESCE(gr.drawn_numbers, '[]'::jsonb)) as balls_called,
           COALESCE(gr.ended_at, gr.started_at, gr.created_at) as settled_at,
           (SELECT COUNT(*) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND gt.status NOT IN ('cancelled', 'refunded') AND ${realPlayerSql('u')}) as tickets_count,
           (SELECT COUNT(DISTINCT gt.user_id) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND gt.status NOT IN ('cancelled', 'refunded') AND ${realPlayerSql('u')}) as unique_players,
           (SELECT COALESCE(SUM(gt.cash_amount), 0) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND gt.status NOT IN ('cancelled', 'refunded') AND ${realPlayerSql('u')}) as real_staked,
           (SELECT COALESCE(SUM(gt.bonus_amount), 0) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND gt.status NOT IN ('cancelled', 'refunded') AND ${realPlayerSql('u')}) as bonus_staked,
           (SELECT COALESCE(SUM(
             CASE WHEN gt.status = 'won'
               THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_cartelas, '[]'::jsonb)), 1), 2)
               ELSE 0
             END
           ), 0) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND ${realPlayerSql('u')}) as real_payout
         FROM game_rounds gr
         WHERE gr.created_at >= $1 AND gr.created_at <= $2
         ORDER BY gr.created_at DESC
         LIMIT 12`,
        [startIso, endIso]
      )
    ]);

    const t = ticketStatsRes.rows[0] || {};
    const w = realWinRes.rows[0] || {};
    const r = roundStatsRes.rows[0] || {};

    const totalTurnover = Number(parseFloat(t.real_turnover || '0').toFixed(2));
    const bonusStaked = Number(parseFloat(t.bonus_turnover || '0').toFixed(2));
    const rawBingoPayouts = Number(parseFloat(w.real_payouts || '0').toFixed(2));
    const realJackpotPayouts = Number(parseFloat(realJackpotRes.rows[0]?.real_jackpot_payouts || '0').toFixed(2));
    const realJackpotHits = parseInt(realJackpotRes.rows[0]?.real_jackpot_hits || '0', 10);
    const totalPayouts = Number(Math.max(0, rawBingoPayouts - realJackpotPayouts).toFixed(2));
    const totalPlatformFee = Number(parseFloat(t.real_platform_fee || '0').toFixed(2));
    const realJackpotFee = Number(parseFloat(t.real_jackpot_fee || '0').toFixed(2));
    const botWonRealCash = Number(parseFloat(t.bot_won_real_cash || '0').toFixed(2));
    const botWonRealFee = Number(parseFloat(t.bot_won_real_fee || '0').toFixed(2));
    const botWonRetainedCash = Number(Math.max(0, botWonRealCash - botWonRealFee).toFixed(2));
    const walletBingoBets = Number(parseFloat(w.wallet_bingo_bets || '0').toFixed(2));
    const playedTotal = Number(parseFloat(playedRes.rows[0]?.played_total || '0').toFixed(2));
    const bingoRefunds = Number(parseFloat(w.bingo_refunds || '0').toFixed(2));
    const unplayedLobbyBets = Math.max(0, walletBingoBets - playedTotal);
    const excessRefunds = Number(Math.max(0, bingoRefunds - unplayedLobbyBets).toFixed(2));
    const netProfitLoss = Number((totalTurnover - totalPayouts - excessRefunds).toFixed(2));
    const displayPotVolume = Number(parseFloat(r.display_pot_volume || '0').toFixed(2));
    const botPotVolume = Number(Math.max(0, displayPotVolume - totalTurnover).toFixed(2));

    const roomsSnapshot = ['room-10', 'room-20', 'room-50', 'room-100'].map(roomId => {
      const room = gameEngine.getRoom(roomId);
      const playersList = Array.isArray(room.players) ? room.players : [];
      const realPlayers = playersList.filter(p => !p.isBot).length;
      const botPlayers = playersList.filter(p => p.isBot).length;
      return {
        roomId: room.id,
        name: room.name,
        stakeAmount: room.stakeAmount,
        roundNumber: room.roundNumber,
        phase: room.phase,
        countdown: Number(room.countdown ?? 0),
        totalPot: room.totalPot,
        realPlayers,
        botPlayers,
        totalPlayers: playersList.length
      };
    });

    return res.json({
      success: true,
      periodLabel: label,
      rooms: roomsSnapshot,
      kpis: {
        uniquePlayersCount: parseInt(t.unique_players || '0', 10),
        winningPlayersCount: parseInt(t.winning_players || '0', 10),
        totalRounds: parseInt(r.total_rounds || '0', 10),
        completedRounds: parseInt(r.completed_rounds || '0', 10),
        ticketsCount: parseInt(t.tickets_count || '0', 10),
        wonTicketsCount: parseInt(t.won_count || '0', 10),
        lostTicketsCount: parseInt(t.lost_count || '0', 10),
        activeTicketsCount: parseInt(t.active_count || '0', 10),
        totalTurnover,
        bonusStaked,
        totalPayouts,
        realJackpotPayouts,
        realJackpotHits,
        totalPlatformFee,
        botWonRetainedCash,
        realJackpotFee,
        excessRefunds,
        netProfitLoss,
        displayPotVolume,
        botPotVolume,
        botWonRounds: parseInt(r.bot_won_rounds || '0', 10),
        realWonRounds: parseInt(r.real_won_rounds || '0', 10)
      },
      recentRounds: recentRoundsRes.rows.map(row => {
        const realStaked = Number(parseFloat(row.real_staked || '0').toFixed(2));
        const bonusStakedRound = Number(parseFloat(row.bonus_staked || '0').toFixed(2));
        const realHouseCommission = parseFloat(row.platform_fee || '0') > 0
          ? Number((realStaked * 0.20).toFixed(2))
          : 0;
        const realPayout = Number(parseFloat(row.real_payout || '0').toFixed(2));
        const hasRealWinner = Array.isArray(row.winner_user_ids) && row.winner_user_ids.length > 0;
        const totalPotNum = parseFloat(row.total_pot || '0');
        const ticketsCountNum = parseInt(row.tickets_count || '0', 10);
        const estimatedBots = row.room_id === 'room-10'
          ? Math.max(0, Math.round(totalPotNum / 10) - ticketsCountNum)
          : 0;
        return {
          id: row.id,
          roomId: row.room_id,
          roundNumber: parseInt(row.round_number || '0', 10),
          phase: row.phase,
          ballsCalled: parseInt(row.balls_called || '0', 10),
          ticketsCount: ticketsCountNum,
          uniquePlayers: parseInt(row.unique_players || '0', 10),
          estimatedBots,
          totalPot: totalPotNum,
          platformFee: parseFloat(row.platform_fee || '0'),
          winnerPayout: parseFloat(row.winner_payout || '0'),
          realStaked,
          bonusStaked: bonusStakedRound,
          realHouseCommission,
          realPayout,
          houseProfitLoss: Number((realStaked - realPayout).toFixed(2)),
          winnerType: row.phase === 'ended' ? (hasRealWinner ? 'real' : 'bot') : 'pending',
          winnerNames: Array.isArray(row.winner_names) ? row.winner_names : [],
          settledAt: row.settled_at
        };
      })
    });
  } catch (err: any) {
    console.error('❌ [Admin Bingo Overview Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Bingo overview' });
  }
});

/**
 * GET /api/admin/bingo/rounds?page=1&limit=20&room=all|room-10|room-20|room-50|room-100&search=
 */
adminBingoRouter.get('/rounds', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100);
    const offset = (page - 1) * limit;
    const room = typeof req.query.room === 'string' ? req.query.room.trim() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const conditions: string[] = [];
    const params: any[] = [];

    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      conditions.push(`gr.created_at >= $${params.length - 1} AND gr.created_at <= $${params.length}`);
    }

    if (['room-10', 'room-20', 'room-50', 'room-100'].includes(room)) {
      params.push(room);
      conditions.push(`gr.room_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(`(CAST(gr.round_number AS TEXT) ILIKE $${idx} OR gr.room_id ILIKE $${idx} OR COALESCE(gr.winner_names::text, '') ILIKE $${idx})`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      query(`SELECT COUNT(*) as total FROM game_rounds gr ${whereSql}`, params),
      query(
        `SELECT
           gr.id,
           gr.room_id,
           gr.round_number,
           gr.phase,
           gr.drawn_numbers,
           gr.total_pot,
           gr.platform_fee,
           gr.winner_payout,
           gr.winner_names,
           gr.winner_user_ids,
           COALESCE(gr.ended_at, gr.started_at, gr.created_at) as settled_at,
           (SELECT COUNT(*) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND ${realPlayerSql('u')}) as tickets_count,
           (SELECT COUNT(DISTINCT gt.user_id) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND ${realPlayerSql('u')}) as unique_players,
           (SELECT COALESCE(SUM(gt.bet_amount), 0) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND gt.status NOT IN ('cancelled', 'refunded') AND ${realPlayerSql('u')}) as real_staked,
           (SELECT COALESCE(SUM(
             CASE WHEN gt.status = 'won'
               THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_cartelas, '[]'::jsonb)), 1), 2)
               ELSE 0
             END
           ), 0) FROM game_tickets gt JOIN users u ON gt.user_id = u.id WHERE gt.round_id = gr.id AND ${realPlayerSql('u')}) as real_payout
         FROM game_rounds gr
         ${whereSql}
         ORDER BY gr.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);
    return res.json({
      success: true,
      rounds: rowsRes.rows.map(row => {
        const realStaked = Number(parseFloat(row.real_staked || '0').toFixed(2));
        const realHouseCommission = parseFloat(row.platform_fee || '0') > 0
          ? Number((realStaked * 0.20).toFixed(2))
          : 0;
        const realPayout = Number(parseFloat(row.real_payout || '0').toFixed(2));
        const hasRealWinner = Array.isArray(row.winner_user_ids) && row.winner_user_ids.length > 0;
        return {
          id: row.id,
          roomId: row.room_id,
          roundNumber: parseInt(row.round_number || '0', 10),
          phase: row.phase,
          drawnNumbers: Array.isArray(row.drawn_numbers) ? row.drawn_numbers : [],
          ticketsCount: parseInt(row.tickets_count || '0', 10),
          uniquePlayers: parseInt(row.unique_players || '0', 10),
          totalPot: parseFloat(row.total_pot || '0'),
          platformFee: parseFloat(row.platform_fee || '0'),
          winnerPayout: parseFloat(row.winner_payout || '0'),
          realStaked,
          realHouseCommission,
          realPayout,
          winnerType: row.phase === 'ended' ? (hasRealWinner ? 'real' : 'bot') : 'pending',
          winnerNames: Array.isArray(row.winner_names) ? row.winner_names : [],
          settledAt: row.settled_at
        };
      }),
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin Bingo Rounds Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch Bingo rounds' });
  }
});

/**
 * GET /api/admin/bingo/tickets?page=1&limit=25&status=all|won|lost|active&room=all|...&search=
 */
adminBingoRouter.get('/tickets', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const room = typeof req.query.room === 'string' ? req.query.room.trim() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const period = typeof req.query.period === 'string' ? req.query.period : 'all';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const conditions: string[] = [];
    const params: any[] = [];

    if (period && period !== 'all') {
      const { startIso, endIso } = resolveEatPeriodBounds(period, from, to);
      params.push(startIso, endIso);
      conditions.push(`gt.created_at >= $${params.length - 1} AND gt.created_at <= $${params.length}`);
    }

    if (['won', 'lost', 'active', 'cancelled'].includes(status)) {
      params.push(status);
      conditions.push(`gt.status = $${params.length}`);
    }
    if (['room-10', 'room-20', 'room-50', 'room-100'].includes(room)) {
      params.push(room);
      conditions.push(`gr.room_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(COALESCE(u.full_name, '') ILIKE $${idx} OR COALESCE(u.phone, '') ILIKE $${idx} OR CAST(gr.round_number AS TEXT) ILIKE $${idx} OR CAST(gt.cartela_id AS TEXT) ILIKE $${idx})`
      );
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [countRes, rowsRes] = await Promise.all([
      query(
        `SELECT COUNT(*) as total
         FROM game_tickets gt
         JOIN game_rounds gr ON gt.round_id = gr.id
         LEFT JOIN users u ON gt.user_id = u.id
         ${whereSql}`,
        params
      ),
      query(
        `SELECT
           gt.id,
           gt.round_id,
           gt.cartela_id,
           gt.bet_amount,
           gt.status,
           gt.created_at,
           gr.room_id,
           gr.round_number,
           CASE
             WHEN gt.status = 'won' THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_user_ids, '[]'::jsonb)), 1), 2)
             ELSE 0.00
           END as payout_amount,
           u.id as user_id,
           u.full_name as player_name,
           u.phone as player_phone
         FROM game_tickets gt
         JOIN game_rounds gr ON gt.round_id = gr.id
         LEFT JOIN users u ON gt.user_id = u.id
         ${whereSql}
         ORDER BY gt.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);
    return res.json({
      success: true,
      tickets: rowsRes.rows.map(r => ({
        id: r.id,
        roundId: r.round_id,
        roundNumber: parseInt(r.round_number || '0', 10),
        roomId: r.room_id,
        cartelaId: parseInt(r.cartela_id || '0', 10),
        betAmount: parseFloat(r.bet_amount || '0'),
        payoutAmount: parseFloat(r.payout_amount || '0'),
        status: r.status,
        createdAt: r.created_at,
        userId: r.user_id,
        playerName: r.player_name || 'Player',
        playerPhone: r.player_phone || '—'
      })),
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin Bingo Tickets Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch Bingo tickets' });
  }
});

/**
 * GET /api/admin/bingo/all-games?game=all|bingo|keno&period=today|yesterday|week|month|all&status=all|won|lost|active&search=&page=1&limit=25
 * Unified All Games History across Bingo & Fast Keno (read-only).
 */
adminBingoRouter.get('/all-games', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const gameFilter = typeof req.query.game === 'string' ? req.query.game : 'all';
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const scope = req.query.scope === 'all' ? 'all' : 'real';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;

    const { startIso, endIso, label } = resolveEatPeriodBounds(period);

    const conditions: string[] = [`g.created_at >= $1`, `g.created_at <= $2`];
    const params: any[] = [startIso, endIso];

    if (gameFilter === 'bingo' || gameFilter === 'keno' || gameFilter === 'aviator') {
      params.push(gameFilter);
      conditions.push(`g.game_type = $${params.length}`);
    }
    if (['won', 'lost', 'active', 'cancelled', 'refunded'].includes(status)) {
      params.push(status);
      conditions.push(`g.status = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      conditions.push(
        `(COALESCE(g.player_name, '') ILIKE $${idx} OR COALESCE(g.player_phone, '') ILIKE $${idx} OR CAST(g.round_number AS TEXT) ILIKE $${idx} OR COALESCE(g.detail, '') ILIKE $${idx})`
      );
    }

    const kpiWhereSql = `WHERE ${[...conditions, 'g.is_real_player = TRUE'].join(' AND ')}`;
    const rowsConditions = scope === 'real' ? [...conditions, 'g.is_real_player = TRUE'] : conditions;
    const rowsWhereSql = `WHERE ${rowsConditions.join(' AND ')}`;

    const unionCte = `
      WITH unified_games AS (
        SELECT
          gt.id::text as id,
          'bingo'::text as game_type,
          gr.round_number,
          gr.room_id as channel,
          CONCAT('Cartela #', gt.cartela_id) as detail,
          gt.bet_amount,
          COALESCE(gt.cash_amount, 0) as cash_amount,
          COALESCE(gt.bonus_amount, 0) as bonus_amount,
          CASE
            WHEN gt.status = 'won' THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_cartelas, '[]'::jsonb)), 1), 2)
            ELSE 0.00
          END as payout_amount,
          CASE
            WHEN gt.status = 'won' THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_cartelas, '[]'::jsonb)), 1), 2)
            ELSE 0.00
          END as cash_payout_amount,
          gt.status,
          gt.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM game_tickets gt
        JOIN game_rounds gr ON gt.round_id = gr.id
        LEFT JOIN users u ON gt.user_id = u.id

        UNION ALL

        SELECT
          kt.id::text as id,
          'keno'::text as game_type,
          kt.round_number,
          CONCAT(kt.spot_count, '-Spot') as channel,
          CONCAT(kt.hit_count, '/', kt.spot_count, ' hits (', kt.multiplier, 'x)') as detail,
          kt.bet_amount,
          CASE WHEN kt.is_bonus = FALSE THEN kt.bet_amount ELSE 0.00 END as cash_amount,
          CASE WHEN kt.is_bonus = TRUE THEN kt.bet_amount ELSE 0.00 END as bonus_amount,
          COALESCE(kt.payout_amount, 0) as payout_amount,
          CASE WHEN kt.is_bonus = FALSE THEN COALESCE(kt.payout_amount, 0) ELSE 0.00 END as cash_payout_amount,
          kt.status,
          kt.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM keno_tickets kt
        LEFT JOIN users u ON kt.user_id = u.id

        UNION ALL

        SELECT
          ab.id::text as id,
          'aviator'::text as game_type,
          ab.round_number,
          CONCAT('Slot #', ab.slot_index + 1) as channel,
          CASE
            WHEN ab.status = 'cashed_out' AND ab.cashout_multiplier IS NOT NULL THEN CONCAT(ab.cashout_multiplier, 'x cashout')
            WHEN ab.auto_cashout IS NOT NULL THEN CONCAT('Auto @', ab.auto_cashout, 'x')
            ELSE 'Manual Cashout'
          END as detail,
          ab.bet_amount,
          COALESCE(ab.real_deducted, ab.bet_amount) as cash_amount,
          COALESCE(ab.bonus_deducted, 0) as bonus_amount,
          COALESCE(ab.payout_amount, 0) as payout_amount,
          CASE WHEN ab.status = 'cashed_out' AND ab.is_bonus = FALSE THEN COALESCE(ab.payout_amount, 0) ELSE 0.00 END as cash_payout_amount,
          CASE WHEN ab.status = 'cashed_out' THEN 'won' ELSE ab.status END as status,
          ab.created_at,
          u.full_name as player_name,
          u.phone as player_phone,
          COALESCE(u.is_test_account, FALSE) as is_test_account,
          COALESCE(u.is_bot, FALSE) as is_bot,
          (${realPlayerSql('u')}) as is_real_player
        FROM aviator_bets ab
        LEFT JOIN users u ON ab.user_id = u.id
      )
    `;

    const [aggRes, rowsCountRes, rowsRes] = await Promise.all([
      query(
        `${unionCte}
         SELECT
           COUNT(*) as total_count,
           COUNT(*) FILTER (WHERE g.game_type = 'bingo') as bingo_count,
           COUNT(*) FILTER (WHERE g.game_type = 'keno') as keno_count,
           COUNT(*) FILTER (WHERE g.game_type = 'aviator') as aviator_count,
           COALESCE(SUM(g.cash_amount) FILTER (WHERE g.status NOT IN ('cancelled', 'refunded')), 0) as total_wagered,
           COALESCE(SUM(g.bonus_amount) FILTER (WHERE g.status NOT IN ('cancelled', 'refunded')), 0) as bonus_wagered,
           COALESCE(SUM(g.cash_payout_amount), 0) as total_payout
         FROM unified_games g
         ${kpiWhereSql}`,
        params
      ),
      query(
        `${unionCte}
         SELECT COUNT(*) as total_rows
         FROM unified_games g
         ${rowsWhereSql}`,
        params
      ),
      query(
        `${unionCte}
         SELECT g.*
         FROM unified_games g
         ${rowsWhereSql}
         ORDER BY g.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const agg = aggRes.rows[0] || {};
    const totalCount = parseInt(agg.total_count || '0', 10);
    const totalRowsCount = parseInt(rowsCountRes.rows[0]?.total_rows || '0', 10);
    const totalWagered = Number(parseFloat(agg.total_wagered || '0').toFixed(2));
    const bonusWagered = Number(parseFloat(agg.bonus_wagered || '0').toFixed(2));
    const totalPayout = Number(parseFloat(agg.total_payout || '0').toFixed(2));

    return res.json({
      success: true,
      periodLabel: label,
      scope,
      kpis: {
        totalTickets: totalCount,
        bingoCount: parseInt(agg.bingo_count || '0', 10),
        kenoCount: parseInt(agg.keno_count || '0', 10),
        aviatorCount: parseInt(agg.aviator_count || '0', 10),
        totalWagered,
        bonusWagered,
        totalPayout,
        houseProfit: Number((totalWagered - totalPayout).toFixed(2))
      },
      items: rowsRes.rows.map(r => ({
        id: r.id,
        gameType: r.game_type as 'bingo' | 'keno' | 'aviator',
        roundNumber: parseInt(r.round_number || '0', 10),
        channel: r.channel || '—',
        detail: r.detail || '—',
        betAmount: parseFloat(r.bet_amount || '0'),
        payoutAmount: parseFloat(r.payout_amount || '0'),
        status: r.status,
        createdAt: r.created_at,
        playerName: r.player_name || 'Player',
        playerPhone: r.player_phone || '—',
        isTestAccount: Boolean(r.is_test_account),
        isBot: Boolean(r.is_bot)
      })),
      totalCount: totalRowsCount,
      page,
      totalPages: Math.ceil(totalRowsCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin All Games History Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load All Games History' });
  }
});

/**
 * GET /api/admin/bingo/jackpot-analytics?period=today|yesterday|week|month|all|custom&from=&to=&room=all&winnerType=all|real|bot&search=&page=1&limit=25
 * Standalone Jackpot Dashboard & Rounds/Winners Audit (real-player-only P&L; bot resets = 0 ETB house loss).
 */
adminBingoRouter.get('/jackpot-analytics', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const room = typeof req.query.room === 'string' ? req.query.room.trim() : 'all';
    const winnerType = typeof req.query.winnerType === 'string' ? req.query.winnerType : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;

    const { startIso, endIso, label } = resolveEatPeriodBounds(period, from, to);

    const ROOM_CONFIG = [
      { id: 'room-10', name: '10 Birr Room', stake: 10, target: 500 },
      { id: 'room-20', name: '20 Birr Room', stake: 20, target: 1000 },
      { id: 'room-50', name: '50 Birr Room', stake: 50, target: 2500 },
      { id: 'room-100', name: '100 Birr VIP', stake: 100, target: 5000 }
    ];

    const poolRes = await query(`SELECT room_id, balance, last_won_amount, last_won_at FROM jackpot_pool`);
    const poolMap = new Map(poolRes.rows.map(r => [r.room_id, r]));

    const pools = ROOM_CONFIG.map(cfg => {
      const liveRoom = gameEngine.getRoom(cfg.id);
      const dbRow = poolMap.get(cfg.id);
      const balance = liveRoom?.jackpotPoolBalance !== undefined
        ? Number(liveRoom.jackpotPoolBalance.toFixed(2))
        : Number(parseFloat(dbRow?.balance || '0').toFixed(2));
      return {
        roomId: cfg.id,
        name: cfg.name,
        stake: cfg.stake,
        balance,
        target: cfg.target,
        progressPercent: Number(Math.min(100, (balance / cfg.target) * 100).toFixed(1)),
        lastWonAmount: parseFloat(dbRow?.last_won_amount || '0'),
        lastWonAt: dbRow?.last_won_at || null
      };
    });

    const totalLivePools = Number(pools.reduce((s, p) => s + p.balance, 0).toFixed(2));

    const contribConditions: string[] = [
      `gt.created_at >= $1`,
      `gt.created_at <= $2`,
      `gt.status NOT IN ('cancelled', 'refunded')`,
      `COALESCE(gr.jackpot_fee, 0) > 0`,
      realPlayerSql('u')
    ];
    const contribParams: any[] = [startIso, endIso];
    if (['room-10', 'room-20', 'room-50', 'room-100'].includes(room)) {
      contribParams.push(room);
      contribConditions.push(`gr.room_id = $${contribParams.length}`);
    }

    const winnerKpiConditions: string[] = [`jw.won_at >= $1`, `jw.won_at <= $2`];
    const winnerKpiParams: any[] = [startIso, endIso];
    if (['room-10', 'room-20', 'room-50', 'room-100'].includes(room)) {
      winnerKpiParams.push(room);
      winnerKpiConditions.push(`jw.room_id = $${winnerKpiParams.length}`);
    }

    const rowConditions: string[] = [...winnerKpiConditions];
    const rowParams: any[] = [...winnerKpiParams];
    if (winnerType === 'real') {
      rowConditions.push(`u.id IS NOT NULL AND ${realPlayerSql('u')}`);
    } else if (winnerType === 'bot') {
      rowConditions.push(`(u.id IS NULL OR COALESCE(u.is_bot, FALSE) = TRUE)`);
    }
    if (search) {
      rowParams.push(`%${search}%`);
      const idx = rowParams.length;
      rowConditions.push(
        `(COALESCE(u.full_name, jw.winner_name, '') ILIKE $${idx} OR COALESCE(u.phone, '') ILIKE $${idx} OR CAST(gr.round_number AS TEXT) ILIKE $${idx})`
      );
    }

    const [contribRes, winnerKpiRes, countRes, rowsRes] = await Promise.all([
      query(
        `SELECT
           COALESCE(SUM(ROUND(gt.cash_amount * 0.024, 2)), 0) as real_jackpot_collected,
           COUNT(DISTINCT gt.round_id) as contributing_rounds
         FROM game_tickets gt
         JOIN users u ON gt.user_id = u.id
         LEFT JOIN game_rounds gr ON gt.round_id = gr.id
         WHERE ${contribConditions.join(' AND ')}`,
        contribParams
      ),
      query(
        `SELECT
           COALESCE(SUM(jw.amount) FILTER (WHERE u.id IS NOT NULL AND ${realPlayerSql('u')}), 0) as real_jackpot_paid,
           COUNT(*) FILTER (WHERE u.id IS NOT NULL AND ${realPlayerSql('u')}) as real_hits_count,
           COUNT(*) FILTER (WHERE u.id IS NULL OR COALESCE(u.is_bot, FALSE) = TRUE) as bot_resets_count
         FROM jackpot_winners jw
         LEFT JOIN users u ON jw.user_id = u.id
         WHERE ${winnerKpiConditions.join(' AND ')}`,
        winnerKpiParams
      ),
      query(
        `SELECT COUNT(*) as total
         FROM jackpot_winners jw
         LEFT JOIN users u ON jw.user_id = u.id
         LEFT JOIN game_rounds gr ON jw.round_id = gr.id
         WHERE ${rowConditions.join(' AND ')}`,
        rowParams
      ),
      query(
        `SELECT
           jw.id,
           jw.room_id,
           jw.round_id,
           jw.amount,
           jw.balls_count,
           jw.won_at,
           COALESCE(u.full_name, jw.winner_name, 'Bot Winner') as winner_name,
           COALESCE(u.phone, '—') as winner_phone,
           COALESCE(u.is_bot, jw.user_id IS NULL) as is_bot,
           gr.round_number,
           gr.total_pot,
           gr.winner_payout
         FROM jackpot_winners jw
         LEFT JOIN users u ON jw.user_id = u.id
         LEFT JOIN game_rounds gr ON jw.round_id = gr.id
         WHERE ${rowConditions.join(' AND ')}
         ORDER BY jw.won_at DESC
         LIMIT $${rowParams.length + 1} OFFSET $${rowParams.length + 2}`,
        [...rowParams, limit, offset]
      )
    ]);

    const realJackpotCollected = Number(parseFloat(contribRes.rows[0]?.real_jackpot_collected || '0').toFixed(2));
    const contributingRounds = parseInt(contribRes.rows[0]?.contributing_rounds || '0', 10);
    const realJackpotPaidOut = Number(parseFloat(winnerKpiRes.rows[0]?.real_jackpot_paid || '0').toFixed(2));
    const realHitsCount = parseInt(winnerKpiRes.rows[0]?.real_hits_count || '0', 10);
    const botResetsCount = parseInt(winnerKpiRes.rows[0]?.bot_resets_count || '0', 10);
    const jackpotNetProfitLoss = Number((realJackpotCollected - realJackpotPaidOut).toFixed(2));
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    return res.json({
      success: true,
      periodLabel: label,
      pools,
      kpis: {
        realJackpotCollected,
        contributingRounds,
        realJackpotPaidOut,
        realHitsCount,
        botResetsCount,
        jackpotNetProfitLoss,
        totalLivePools
      },
      items: rowsRes.rows.map(r => {
        const amt = parseFloat(r.amount || '0');
        const isBot = Boolean(r.is_bot);
        return {
          id: r.id,
          roomId: r.room_id,
          roundNumber: r.round_number ? parseInt(r.round_number, 10) : null,
          winnerName: r.winner_name,
          winnerPhone: r.winner_phone,
          isBot,
          ballsCount: parseInt(r.balls_count || '0', 10),
          amount: amt,
          houseImpact: isBot ? 0 : -amt,
          totalPot: parseFloat(r.total_pot || '0'),
          wonAt: r.won_at
        };
      }),
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin Bingo Jackpot Analytics Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load Jackpot analytics' });
  }
});
