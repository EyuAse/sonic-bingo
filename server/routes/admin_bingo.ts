import { Router, Response } from 'express';
import { query } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { gameEngine } from '../game/BingoGameEngine.ts';

export const adminBingoRouter = Router();

function resolvePeriodBounds(period: string): { startIso: string; endIso: string; label: string } {
  const now = new Date();

  if (period === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { startIso: start.toISOString(), endIso: now.toISOString(), label: 'Today' };
  }

  if (period === 'yesterday') {
    const start = new Date(now);
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { startIso: start.toISOString(), endIso: end.toISOString(), label: 'Yesterday' };
  }

  if (period === 'week') {
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { startIso: start.toISOString(), endIso: now.toISOString(), label: 'Last 7 Days' };
  }

  if (period === 'month') {
    const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { startIso: start.toISOString(), endIso: now.toISOString(), label: 'Last 30 Days' };
  }

  return {
    startIso: new Date('2024-01-01T00:00:00.000Z').toISOString(),
    endIso: now.toISOString(),
    label: 'All Time'
  };
}

/**
 * GET /api/admin/bingo/overview?period=today|yesterday|week|month|all
 * Read-only Bingo Dashboard telemetry: live 4-room snapshot, rounds, cartelas, turnover, payouts & house fee.
 */
adminBingoRouter.get('/overview', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'today';
    const { startIso, endIso, label } = resolvePeriodBounds(period);

    const [ticketStatsRes, roundStatsRes, recentRoundsRes] = await Promise.all([
      query(
        `SELECT
           COUNT(DISTINCT user_id) as unique_players,
           COUNT(*) as tickets_count,
           COUNT(*) FILTER (WHERE status = 'won') as won_count,
           COUNT(*) FILTER (WHERE status = 'lost') as lost_count,
           COUNT(*) FILTER (WHERE status = 'active') as active_count,
           COALESCE(SUM(bet_amount), 0) as total_turnover
         FROM game_tickets
         WHERE created_at >= $1 AND created_at <= $2`,
        [startIso, endIso]
      ),
      query(
        `SELECT
           COUNT(*) as total_rounds,
           COUNT(*) FILTER (WHERE phase IN ('winner', 'ended')) as completed_rounds,
           COALESCE(SUM(total_pot), 0) as total_pot,
           COALESCE(SUM(winner_payout), 0) as total_payouts,
           COALESCE(SUM(platform_fee), 0) as total_platform_fee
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
           jsonb_array_length(COALESCE(gr.drawn_numbers, '[]'::jsonb)) as balls_called,
           COALESCE(gr.ended_at, gr.started_at, gr.created_at) as settled_at,
           (SELECT COUNT(*) FROM game_tickets gt WHERE gt.round_id = gr.id) as tickets_count,
           (SELECT COUNT(DISTINCT gt.user_id) FROM game_tickets gt WHERE gt.round_id = gr.id) as unique_players
         FROM game_rounds gr
         ORDER BY gr.created_at DESC
         LIMIT 10`
      )
    ]);

    const t = ticketStatsRes.rows[0] || {};
    const r = roundStatsRes.rows[0] || {};

    const totalTurnover = Number(parseFloat(r.total_pot || t.total_turnover || '0').toFixed(2));
    const totalPayouts = Number(parseFloat(r.total_payouts || '0').toFixed(2));
    const totalPlatformFee = Number(parseFloat(r.total_platform_fee || '0').toFixed(2));
    const netProfitLoss = totalPlatformFee;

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
        totalRounds: parseInt(r.total_rounds || '0', 10),
        completedRounds: parseInt(r.completed_rounds || '0', 10),
        ticketsCount: parseInt(t.tickets_count || '0', 10),
        wonTicketsCount: parseInt(t.won_count || '0', 10),
        lostTicketsCount: parseInt(t.lost_count || '0', 10),
        activeTicketsCount: parseInt(t.active_count || '0', 10),
        totalTurnover,
        totalPayouts,
        totalPlatformFee,
        netProfitLoss
      },
      recentRounds: recentRoundsRes.rows.map(row => ({
        id: row.id,
        roomId: row.room_id,
        roundNumber: parseInt(row.round_number || '0', 10),
        phase: row.phase,
        ballsCalled: parseInt(row.balls_called || '0', 10),
        ticketsCount: parseInt(row.tickets_count || '0', 10),
        uniquePlayers: parseInt(row.unique_players || '0', 10),
        totalPot: parseFloat(row.total_pot || '0'),
        platformFee: parseFloat(row.platform_fee || '0'),
        winnerPayout: parseFloat(row.winner_payout || '0'),
        winnerNames: Array.isArray(row.winner_names) ? row.winner_names : [],
        settledAt: row.settled_at
      }))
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

    const conditions: string[] = [];
    const params: any[] = [];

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
           COALESCE(gr.ended_at, gr.started_at, gr.created_at) as settled_at,
           (SELECT COUNT(*) FROM game_tickets gt WHERE gt.round_id = gr.id) as tickets_count,
           (SELECT COUNT(DISTINCT gt.user_id) FROM game_tickets gt WHERE gt.round_id = gr.id) as unique_players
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
      rounds: rowsRes.rows.map(row => ({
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
        winnerNames: Array.isArray(row.winner_names) ? row.winner_names : [],
        settledAt: row.settled_at
      })),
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

    const conditions: string[] = [];
    const params: any[] = [];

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
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 25, 1), 100);
    const offset = (page - 1) * limit;

    const { startIso, endIso, label } = resolvePeriodBounds(period);

    const conditions: string[] = [`g.created_at >= $1`, `g.created_at <= $2`];
    const params: any[] = [startIso, endIso];

    if (gameFilter === 'bingo' || gameFilter === 'keno') {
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

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const unionCte = `
      WITH unified_games AS (
        SELECT
          gt.id::text as id,
          'bingo'::text as game_type,
          gr.round_number,
          gr.room_id as channel,
          CONCAT('Cartela #', gt.cartela_id) as detail,
          gt.bet_amount,
          CASE
            WHEN gt.status = 'won' THEN ROUND(COALESCE(gr.winner_payout, 0) / GREATEST(jsonb_array_length(COALESCE(gr.winner_user_ids, '[]'::jsonb)), 1), 2)
            ELSE 0.00
          END as payout_amount,
          gt.status,
          gt.created_at,
          u.full_name as player_name,
          u.phone as player_phone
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
          COALESCE(kt.payout_amount, 0) as payout_amount,
          kt.status,
          kt.created_at,
          u.full_name as player_name,
          u.phone as player_phone
        FROM keno_tickets kt
        LEFT JOIN users u ON kt.user_id = u.id
      )
    `;

    const [aggRes, rowsRes] = await Promise.all([
      query(
        `${unionCte}
         SELECT
           COUNT(*) as total_count,
           COUNT(*) FILTER (WHERE g.game_type = 'bingo') as bingo_count,
           COUNT(*) FILTER (WHERE g.game_type = 'keno') as keno_count,
           COALESCE(SUM(g.bet_amount), 0) as total_wagered,
           COALESCE(SUM(g.payout_amount), 0) as total_payout
         FROM unified_games g
         ${whereSql}`,
        params
      ),
      query(
        `${unionCte}
         SELECT g.*
         FROM unified_games g
         ${whereSql}
         ORDER BY g.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const agg = aggRes.rows[0] || {};
    const totalCount = parseInt(agg.total_count || '0', 10);
    const totalWagered = Number(parseFloat(agg.total_wagered || '0').toFixed(2));
    const totalPayout = Number(parseFloat(agg.total_payout || '0').toFixed(2));

    return res.json({
      success: true,
      periodLabel: label,
      kpis: {
        totalTickets: totalCount,
        bingoCount: parseInt(agg.bingo_count || '0', 10),
        kenoCount: parseInt(agg.keno_count || '0', 10),
        totalWagered,
        totalPayout,
        houseProfit: Number((totalWagered - totalPayout).toFixed(2))
      },
      items: rowsRes.rows.map(r => ({
        id: r.id,
        gameType: r.game_type as 'bingo' | 'keno',
        roundNumber: parseInt(r.round_number || '0', 10),
        channel: r.channel || '—',
        detail: r.detail || '—',
        betAmount: parseFloat(r.bet_amount || '0'),
        payoutAmount: parseFloat(r.payout_amount || '0'),
        status: r.status,
        createdAt: r.created_at,
        playerName: r.player_name || 'Player',
        playerPhone: r.player_phone || '—'
      })),
      totalCount,
      page,
      totalPages: Math.ceil(totalCount / limit) || 1
    });
  } catch (err: any) {
    console.error('❌ [Admin All Games History Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to load All Games History' });
  }
});
