import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, withTransaction, getDatabaseStorageStats } from '../db.ts';
import { requireAdmin, AuthenticatedRequest } from '../middleware/auth.ts';
import { io } from '../io.ts';
import { gameEngine } from '../game/BingoGameEngine.ts';
import { calculateRoom10TargetBots, ETHIOPIAN_200_BOT_ROSTER, getRoom10HourlyBounds } from '../game/ethiopianBotRoster.ts';
import { exportDatabaseBackup } from '../scripts/backup_database.ts';
import { coinService } from '../services/coinService.ts';
import { adminPlayersRouter } from './admin_players.ts';
import { adminRewardsRouter } from './admin_rewards.ts';
import { adminCashflowRouter } from './admin_cashflow.ts';
import { buildPlayerSearchCondition, resolveEatPeriodBounds } from '../utils/adminFilters.ts';
import { adminKenoRouter } from './admin_keno.ts';
import { adminBingoRouter } from './admin_bingo.ts';
import { adminAffiliatesRouter } from './admin_affiliates.ts';
import { ensureMultiHotTable } from './multi_hot.ts';
import { realPlayerSql, nonTestUserSql } from '../utils/adminFilters.ts';

const router = Router();

// Mount Dedicated Player Accounts Router
router.use('/players', adminPlayersRouter);

// Mount Dedicated Bonus & Reward Management Router
router.use('/rewards', adminRewardsRouter);

// Mount Dedicated Cashflow & Treasury Router
router.use('/cashflow', adminCashflowRouter);

// Mount Dedicated Fast Keno Admin Router
router.use('/keno', adminKenoRouter);

// Mount Dedicated Bingo & All Games History Admin Router
router.use('/bingo', adminBingoRouter);

// Mount Dedicated Affiliate Manager Router
router.use('/affiliates', adminAffiliatesRouter);

/**
 * Get All Real Users from Neon DB
 */
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    const limitParam = req.query.limit as string;
    let limit = 50;
    if (limitParam === 'all') {
      limit = 5000;
    } else if (limitParam) {
      limit = Math.min(Math.max(parseInt(limitParam, 10) || 50, 1), 2000);
    }
    const offset = (page - 1) * limit;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy.trim() : 'newest';
    const segment = typeof req.query.segment === 'string' ? req.query.segment.trim() : 'all';

    // Map allowed sort orders to secure SQL expressions
    const SORT_MAP: Record<string, string> = {
      'balance-desc': 'COALESCE(w.balance, 0) DESC, u.created_at DESC',
      'deposit-desc': '"totalDeposited" DESC, u.created_at DESC',
      'referrals-desc': '"referralCount" DESC, u.created_at DESC',
      'newest': 'u.created_at DESC'
    };
    const orderClause = SORT_MAP[sortBy] || SORT_MAP['newest'];

    // Map segment filters to secure SQL conditions
    let segmentCondition = '';
    if (segment === 'active') {
      segmentCondition = " AND u.status = 'active'";
    } else if (segment === 'suspended') {
      segmentCondition = " AND u.status = 'suspended'";
    } else if (segment === 'vip') {
      segmentCondition = " AND COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = u.id AND status = 'approved'), 0) >= 1000";
    } else if (segment === 'bonus') {
      segmentCondition = " AND COALESCE(w.bonus, 0) > 0";
    }

    const countQuery = `
      SELECT 
        COUNT(*) as total_count,
        COUNT(*) FILTER (WHERE u.status = 'active') as active_count,
        COUNT(*) FILTER (WHERE u.status = 'suspended') as suspended_count,
        COUNT(*) FILTER (WHERE COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = u.id AND status = 'approved'), 0) >= 1000) as vip_count,
        COUNT(*) FILTER (WHERE COALESCE(w.bonus, 0) > 0) as bonus_count,
        COALESCE(SUM(w.balance), 0) as total_cash_float,
        COALESCE(SUM(w.bonus), 0) as total_bonus_float
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      WHERE u.role = 'player' 
        AND (u.is_bot IS NULL OR u.is_bot = false)
        AND u.full_name NOT LIKE 'Synthetic%'
    `;

    const hasFilter = Boolean(search || segmentCondition);

    const searchParams: any[] = [];
    const searchCondSql = search ? `AND ${buildPlayerSearchCondition(search, searchParams, 'u', false)}` : '';

    const filterCountQuery = `
        SELECT COUNT(*) as filtered_count
        FROM users u
        LEFT JOIN wallets w ON u.id = w.user_id
        WHERE u.role = 'player' 
          AND (u.is_bot IS NULL OR u.is_bot = false)
          AND u.full_name NOT LIKE 'Synthetic%'
          ${segmentCondition}
          ${searchCondSql}
      `;

    const usersQuery = `
        SELECT 
          u.id,
          u.full_name as name,
          u.phone as phone,
          u.telegram_username,
          u.telegram_id,
          COALESCE(w.balance, 0.00) as balance,
          COALESCE(w.bonus, 0.00) as bonus,
          u.status,
          u.role,
          u.created_at as "createdAt",
          COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = u.id AND status = 'approved'), 0) as "totalDeposited",
          COALESCE((SELECT SUM(amount) FROM withdrawal_requests WHERE user_id = u.id AND status = 'approved'), 0) as "totalWithdrawn",
          COALESCE((SELECT COUNT(*) FROM referrals WHERE referrer_id = u.id), 0) as "referralCount"
        FROM users u
        LEFT JOIN wallets w ON u.id = w.user_id
        WHERE u.role = 'player' 
          AND (u.is_bot IS NULL OR u.is_bot = false)
          AND u.full_name NOT LIKE 'Synthetic%'
          ${segmentCondition}
          ${searchCondSql}
        ORDER BY ${orderClause}
        LIMIT $${searchParams.length + 1} OFFSET $${searchParams.length + 2}
      `;

    const [countRes, filterCountRes, usersRes] = await Promise.all([
      query(countQuery),
      hasFilter
        ? (search ? query(filterCountQuery, searchParams) : query(filterCountQuery))
        : Promise.resolve({ rows: [] } as any),
      query(usersQuery, [...searchParams, limit, offset])
    ]);

    const statsRow = countRes.rows[0] || {};
    const totalCount = parseInt(statsRow.total_count || '0', 10);
    const filteredCount = hasFilter
      ? parseInt(filterCountRes.rows[0]?.filtered_count || '0', 10)
      : totalCount;

    const stats = {
      totalPlayers: totalCount,
      activePlayers: parseInt(statsRow.active_count || '0', 10),
      suspendedPlayers: parseInt(statsRow.suspended_count || '0', 10),
      vipPlayers: parseInt(statsRow.vip_count || '0', 10),
      bonusPlayers: parseInt(statsRow.bonus_count || '0', 10),
      totalCashFloat: parseFloat(statsRow.total_cash_float || '0'),
      totalBonusFloat: parseFloat(statsRow.total_bonus_float || '0')
    };

    const formatted = usersRes.rows.map(u => ({
      id: u.id,
      name: u.name,
      phone: u.phone,
      telegramUsername: u.telegram_username,
      telegramId: u.telegram_id,
      balance: parseFloat(u.balance),
      bonus: parseFloat(u.bonus),
      referralCount: parseInt(u.referralCount, 10) || 0,
      totalDeposited: parseFloat(u.totalDeposited),
      totalWithdrawn: parseFloat(u.totalWithdrawn),
      status: u.status,
      role: u.role,
      createdAt: u.createdAt
    }));

    return res.json({
      success: true,
      users: formatted,
      totalCount: filteredCount,
      totalPlayers: totalCount,
      page,
      limit,
      totalPages: Math.ceil(filteredCount / limit) || 1,
      sortBy,
      segment,
      stats
    });
  } catch (error: any) {
    console.error('❌ [Admin Users Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve users' });
  }
});

/**
 * GET /api/admin/cashier-ledger
 * Authoritative P2P Cashier Surveillance & Network Audit Ledger
 * Combines Agent Deposits, Agent Withdrawals, and Historical Direct Transactions
 */
router.get('/cashier-ledger', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { timeframe = 'today', rail = 'all', status = 'all', type = 'all', search } = req.query as {
      timeframe?: string;
      rail?: string;
      status?: string;
      type?: string;
      search?: string;
    };

    const resolveDateSql = (col: string) => {
      if (timeframe === 'today') return `${col} >= CURRENT_DATE`;
      if (timeframe === 'yesterday') return `${col} >= CURRENT_DATE - INTERVAL '1 day' AND ${col} < CURRENT_DATE`;
      if (timeframe === 'week') return `${col} >= NOW() - INTERVAL '7 days'`;
      if (timeframe === 'month') return `${col} >= NOW() - INTERVAL '30 days'`;
      return '1=1';
    };

    const adrDateSql = resolveDateSql('COALESCE(adr.resolved_at, adr.created_at)');
    const awrDateSql = resolveDateSql('COALESCE(awr.resolved_at, awr.created_at)');
    const wrDateSql = resolveDateSql('COALESCE(wr.reviewed_at, wr.created_at)');
    const adrCreatedSql = resolveDateSql('adr.created_at');
    const awrCreatedSql = resolveDateSql('awr.created_at');
    const wrCreatedSql = resolveDateSql('wr.created_at');
    const voucherDateSql = resolveDateSql('COALESCE(v.redeemed_at, v.created_at)');

    // 1. Authoritative Network KPI Ribbon from PostgreSQL (excluding test accounts)
    const [depStatsRes, wdStatsRes, directWdStatsRes, voucherStatsRes, pendingStatsRes, rejectedStatsRes, floatStatsRes, commStatsRes] = await Promise.all([
      // Settled P2P Deposits in selected period
      query(`
        SELECT 
          COALESCE(SUM(adr.amount), 0) as amount,
          COUNT(*) as count,
          COALESCE(SUM(adr.amount * 0.05), 0) as commission
        FROM agent_deposit_requests adr
        JOIN users u ON adr.player_id = u.id
        WHERE adr.status = 'approved'
          AND ${nonTestUserSql('u')}
          AND ${adrDateSql}
      `),
      // Settled P2P Withdrawals in selected period
      query(`
        SELECT 
          COALESCE(SUM(awr.amount), 0) as amount,
          COUNT(*) as count,
          COALESCE(SUM(COALESCE(awr.agent_commission_earned, awr.amount * 0.02)), 0) as commission
        FROM agent_withdrawal_requests awr
        JOIN users u ON awr.player_id = u.id
        WHERE awr.status IN ('approved', 'completed')
          AND ${nonTestUserSql('u')}
          AND ${awrDateSql}
      `),
      // Settled Direct Withdrawals (approved by Withdrawal Admin) in selected period
      query(`
        SELECT
          COALESCE(SUM(wr.amount), 0) as amount,
          COUNT(*) as count
        FROM withdrawal_requests wr
        JOIN users u ON wr.user_id = u.id
        WHERE wr.status = 'approved'
          AND ${nonTestUserSql('u')}
          AND ${wrDateSql}
      `),
      // Redeemed Agent Cashout Vouchers in selected period
      query(`
        SELECT
          COALESCE(SUM(v.amount), 0) as amount,
          COUNT(*) as count,
          COALESCE(SUM(COALESCE(v.agent_commission_earned, ROUND(v.amount * 0.015, 2))), 0) as commission
        FROM agent_cashout_vouchers v
        JOIN users u ON v.user_id = u.id
        WHERE v.status = 'redeemed'
          AND ${nonTestUserSql('u')}
          AND ${voucherDateSql}
      `),
      // Pending Action Queue (currently open pending P2P deposits + P2P withdrawals + Direct withdrawals)
      query(`
        SELECT
          (SELECT COUNT(*) FROM agent_deposit_requests adr JOIN users u ON adr.player_id = u.id WHERE adr.status = 'pending' AND ${nonTestUserSql('u')}) as pending_dep_count,
          (SELECT COALESCE(SUM(adr.amount), 0) FROM agent_deposit_requests adr JOIN users u ON adr.player_id = u.id WHERE adr.status = 'pending' AND ${nonTestUserSql('u')}) as pending_dep_amount,
          (SELECT COUNT(*) FROM agent_withdrawal_requests awr JOIN users u ON awr.player_id = u.id WHERE awr.status = 'pending' AND ${nonTestUserSql('u')}) +
          (SELECT COUNT(*) FROM withdrawal_requests wr JOIN users u ON wr.user_id = u.id WHERE wr.status = 'pending' AND ${nonTestUserSql('u')}) as pending_wd_count,
          (SELECT COALESCE(SUM(awr.amount), 0) FROM agent_withdrawal_requests awr JOIN users u ON awr.player_id = u.id WHERE awr.status = 'pending' AND ${nonTestUserSql('u')}) +
          (SELECT COALESCE(SUM(wr.amount), 0) FROM withdrawal_requests wr JOIN users u ON wr.user_id = u.id WHERE wr.status = 'pending' AND ${nonTestUserSql('u')}) as pending_wd_amount
      `),
      // Rejected orders in selected period (P2P + Direct withdrawals)
      query(`
        SELECT
          (SELECT COUNT(*) FROM agent_deposit_requests adr JOIN users u ON adr.player_id = u.id WHERE adr.status = 'rejected' AND ${nonTestUserSql('u')} AND ${adrCreatedSql}) +
          (SELECT COUNT(*) FROM agent_withdrawal_requests awr JOIN users u ON awr.player_id = u.id WHERE awr.status = 'rejected' AND ${nonTestUserSql('u')} AND ${awrCreatedSql}) +
          (SELECT COUNT(*) FROM withdrawal_requests wr JOIN users u ON wr.user_id = u.id WHERE wr.status = 'rejected' AND ${nonTestUserSql('u')} AND ${wrCreatedSql}) as rejected_count
      `),
      // Agent Float in Circulation
      query(`
        SELECT COALESCE(SUM(wallet_balance), 0) as total_float
        FROM agent_profiles
        WHERE status = 'active'
      `),
      // Total Agent Commission Distributed
      query(`
        SELECT COALESCE(SUM(commission_earned), 0) as total_comm
        FROM agent_commissions
      `)
    ]);

    const settledDepositsAmount = parseFloat(depStatsRes.rows[0]?.amount || '0');
    const settledDepositsCount = parseInt(depStatsRes.rows[0]?.count || '0', 10);
    const settledP2pWithdrawalsCount =
      parseInt(wdStatsRes.rows[0]?.count || '0', 10) +
      parseInt(voucherStatsRes.rows[0]?.count || '0', 10);
    const settledDirectWithdrawalsCount = parseInt(directWdStatsRes.rows[0]?.count || '0', 10);
    const settledWithdrawalsAmount =
      parseFloat(wdStatsRes.rows[0]?.amount || '0') +
      parseFloat(voucherStatsRes.rows[0]?.amount || '0') +
      parseFloat(directWdStatsRes.rows[0]?.amount || '0');
    const settledWithdrawalsCount = settledP2pWithdrawalsCount + settledDirectWithdrawalsCount;
    const pendingDepositsCount = parseInt(pendingStatsRes.rows[0]?.pending_dep_count || '0', 10);
    const pendingWithdrawalsCount = parseInt(pendingStatsRes.rows[0]?.pending_wd_count || '0', 10);
    const pendingAmount =
      parseFloat(pendingStatsRes.rows[0]?.pending_dep_amount || '0') +
      parseFloat(pendingStatsRes.rows[0]?.pending_wd_amount || '0');

    const stats = {
      pendingAmount: Number(pendingAmount.toFixed(2)),
      pendingCount: pendingDepositsCount + pendingWithdrawalsCount,
      pendingDepositsCount,
      pendingWithdrawalsCount,
      settledDepositsAmount: Number(settledDepositsAmount.toFixed(2)),
      settledDepositsCount,
      settledWithdrawalsAmount: Number(settledWithdrawalsAmount.toFixed(2)),
      settledWithdrawalsCount,
      settledP2pWithdrawalsCount,
      settledDirectWithdrawalsCount,
      netCashierFlow: Number((settledDepositsAmount - settledWithdrawalsAmount).toFixed(2)),
      rejectedOrdersCount: parseInt(rejectedStatsRes.rows[0]?.rejected_count || '0', 10),
      todayDepositsAmount: settledDepositsAmount,
      todayDepositsCount: settledDepositsCount,
      todayDepositsCommission: parseFloat(depStatsRes.rows[0]?.commission || '0'),
      todayWithdrawalsAmount: settledWithdrawalsAmount,
      todayWithdrawalsCount: settledWithdrawalsCount,
      todayWithdrawalsFee: parseFloat(wdStatsRes.rows[0]?.commission || '0'),
      agentFloatCirculation: parseFloat(floatStatsRes.rows[0]?.total_float || '0'),
      totalCommissionDistributed: parseFloat(commStatsRes.rows[0]?.total_comm || '0')
    };

    // 2. Build Unified Surveillance Ledger Query
    const whereClauses: string[] = [];
    const queryParams: any[] = [];

    if (timeframe === 'today') {
      whereClauses.push(`created_at >= CURRENT_DATE`);
    } else if (timeframe === 'yesterday') {
      whereClauses.push(`created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE`);
    } else if (timeframe === 'week') {
      whereClauses.push(`created_at >= NOW() - INTERVAL '7 days'`);
    } else if (timeframe === 'month') {
      whereClauses.push(`created_at >= NOW() - INTERVAL '30 days'`);
    }

    if (rail && rail !== 'all') {
      queryParams.push(rail);
      whereClauses.push(`payment_method = $${queryParams.length}`);
    }

    if (status && status !== 'all') {
      queryParams.push(status);
      whereClauses.push(`status = $${queryParams.length}`);
    }

    if (type && type !== 'all') {
      queryParams.push(type);
      whereClauses.push(`type = $${queryParams.length}`);
    }

    if (search && search.trim()) {
      queryParams.push(`%${search.trim().toLowerCase()}%`);
      const pIdx = queryParams.length;
      whereClauses.push(`(
        LOWER(COALESCE(user_name, '')) LIKE $${pIdx} OR 
        LOWER(COALESCE(user_phone, '')) LIKE $${pIdx} OR 
        LOWER(COALESCE(player_phone, '')) LIKE $${pIdx} OR 
        LOWER(COALESCE(agent_code, '')) LIKE $${pIdx} OR 
        LOWER(COALESCE(agent_name, '')) LIKE $${pIdx} OR 
        LOWER(COALESCE(reference_number, '')) LIKE $${pIdx}
      )`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const ledgerSql = `
      WITH p2p_txs AS (
        SELECT 
          adr.id,
          'deposit' as type,
          adr.amount,
          adr.payment_method,
          adr.player_phone,
          adr.transaction_code as reference_number,
          adr.status,
          adr.rejection_reason,
          adr.screenshot_url as receipt_image,
          ROUND(adr.amount * 0.05, 2) as agent_commission,
          adr.created_at,
          adr.resolved_at,
          u.id as user_id,
          u.full_name as user_name,
          u.phone as user_phone,
          ap.id as agent_id,
          ap.agent_code,
          COALESCE(au.full_name, ap.telebirr_name, CONCAT('Sonic Agent #', ap.agent_code)) as agent_name,
          ap.telebirr_phone as agent_telebirr,
          ap.cbe_account as agent_cbe
        FROM agent_deposit_requests adr
        JOIN users u ON adr.player_id = u.id
        JOIN agent_profiles ap ON adr.agent_id = ap.id
        LEFT JOIN users au ON ap.user_id = au.id

        UNION ALL

        SELECT 
          awr.id,
          'withdrawal' as type,
          awr.amount,
          awr.payout_method as payment_method,
          awr.payout_account as player_phone,
          COALESCE(awr.agent_tx_ref, CONCAT('WD-', UPPER(awr.payout_method), '-', SUBSTRING(CAST(awr.id as TEXT), 1, 6))) as reference_number,
          awr.status,
          awr.rejection_reason,
          NULL as receipt_image,
          COALESCE(awr.agent_commission_earned, ROUND(awr.amount * 0.02, 2)) as agent_commission,
          awr.created_at,
          awr.resolved_at,
          u.id as user_id,
          u.full_name as user_name,
          u.phone as user_phone,
          ap.id as agent_id,
          ap.agent_code,
          COALESCE(au.full_name, ap.telebirr_name, CONCAT('Sonic Agent #', ap.agent_code)) as agent_name,
          ap.telebirr_phone as agent_telebirr,
          ap.cbe_account as agent_cbe
        FROM agent_withdrawal_requests awr
        JOIN users u ON awr.player_id = u.id
        JOIN agent_profiles ap ON awr.agent_id = ap.id
        LEFT JOIN users au ON ap.user_id = au.id

        UNION ALL

        SELECT
          v.id,
          'withdrawal' as type,
          v.amount,
          'Cash Counter' as payment_method,
          COALESCE(u.phone, '') as player_phone,
          v.voucher_code as reference_number,
          'approved' as status,
          NULL as rejection_reason,
          NULL as receipt_image,
          COALESCE(v.agent_commission_earned, ROUND(v.amount * 0.015, 2)) as agent_commission,
          COALESCE(v.redeemed_at, v.created_at) as created_at,
          v.redeemed_at as resolved_at,
          u.id as user_id,
          u.full_name as user_name,
          u.phone as user_phone,
          ap.id as agent_id,
          ap.agent_code,
          COALESCE(au.full_name, ap.telebirr_name, CONCAT('Sonic Agent #', ap.agent_code)) as agent_name,
          ap.telebirr_phone as agent_telebirr,
          ap.cbe_account as agent_cbe
        FROM agent_cashout_vouchers v
        JOIN users u ON v.user_id = u.id
        JOIN agent_profiles ap ON v.redeemed_by_agent_id = ap.id
        LEFT JOIN users au ON ap.user_id = au.id
        WHERE v.status = 'redeemed'

        UNION ALL

        SELECT
          wr.id,
          'withdrawal' as type,
          wr.amount,
          COALESCE(wr.payment_method, 'Telebirr') as payment_method,
          COALESCE(wr.account_phone, u.phone, '') as player_phone,
          COALESCE(wr.payout_reference, CONCAT('WD-', UPPER(COALESCE(wr.payment_method, 'TELEBIRR')), '-', SUBSTRING(CAST(wr.id as TEXT), 1, 6))) as reference_number,
          wr.status,
          wr.rejection_reason,
          NULL as receipt_image,
          0.00 as agent_commission,
          COALESCE(wr.reviewed_at, wr.created_at) as created_at,
          wr.reviewed_at as resolved_at,
          u.id as user_id,
          u.full_name as user_name,
          u.phone as user_phone,
          NULL::uuid as agent_id,
          'WD-ADMIN' as agent_code,
          COALESCE(wr.reviewed_by_name, 'Withdrawal Admin') as agent_name,
          NULL as agent_telebirr,
          NULL as agent_cbe
        FROM withdrawal_requests wr
        JOIN users u ON wr.user_id = u.id
        WHERE ${nonTestUserSql('u')}

        UNION ALL

        SELECT 
          dr.id,
          'deposit' as type,
          dr.amount,
          dr.payment_method,
          dr.player_phone,
          dr.transaction_ref as reference_number,
          dr.status,
          dr.admin_notes as rejection_reason,
          CASE WHEN (dr.receipt_image IS NOT NULL AND dr.receipt_image != '' AND dr.receipt_image NOT LIKE '[ARCHIVED%') THEN CONCAT('/api/admin/deposits/', dr.id, '/receipt') ELSE NULL END as receipt_image,
          0.00 as agent_commission,
          dr.created_at,
          dr.reviewed_at as resolved_at,
          u.id as user_id,
          u.full_name as user_name,
          u.phone as user_phone,
          NULL as agent_id,
          'DIRECT' as agent_code,
          'Central Treasury' as agent_name,
          NULL as agent_telebirr,
          NULL as agent_cbe
        FROM deposit_requests dr
        JOIN users u ON dr.user_id = u.id
        WHERE ${nonTestUserSql('u')}
      )
      SELECT * FROM p2p_txs
      ${whereSql}
      ORDER BY created_at DESC
      LIMIT 200;
    `;

    const txRes = await query(ledgerSql, queryParams);

    const formattedTxs = txRes.rows.map(r => ({
      id: r.id,
      type: r.type,
      amount: parseFloat(r.amount),
      paymentMethod: r.payment_method,
      playerPhone: r.player_phone,
      referenceNumber: r.reference_number,
      status: r.status,
      rejectionReason: r.rejection_reason,
      receiptImage: r.receipt_image,
      agentCommission: parseFloat(r.agent_commission || '0'),
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
      userId: r.user_id,
      userName: r.user_name,
      userPhone: r.user_phone,
      agentId: r.agent_id,
      agentCode: r.agent_code,
      agentName: r.agent_name,
      agentTelebirr: r.agent_telebirr,
      agentCbe: r.agent_cbe
    }));

    return res.json({
      success: true,
      stats,
      transactions: formattedTxs
    });
  } catch (error: any) {
    console.error('❌ [Admin Cashier Ledger Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve cashier audit ledger' });
  }
});

/**
 * Get All Deposit Requests (Admin/Cashier View)
 */
router.get('/deposits', requireAdmin, async (_req, res) => {
  try {
    const depositRes = await query(`
      SELECT 
        d.id,
        d.user_id,
        d.amount,
        d.payment_method,
        d.player_phone,
        d.transaction_ref,
        d.status,
        d.admin_notes,
        d.reviewed_at,
        d.created_at,
        (d.receipt_image IS NOT NULL AND d.receipt_image != '' AND d.receipt_image NOT LIKE '[ARCHIVED%') as has_receipt,
        u.full_name as user_name,
        u.phone as user_phone,
        u.telegram_username,
        COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = d.user_id AND status = 'approved'), 0) as user_lifetime_deposits,
        COALESCE((SELECT SUM(amount) FROM withdrawal_requests WHERE user_id = d.user_id AND status = 'approved'), 0) as user_lifetime_withdrawals
      FROM deposit_requests d
      JOIN users u ON d.user_id = u.id
      ORDER BY d.created_at DESC
      LIMIT 100
    `);

    const formatted = depositRes.rows.map(d => ({
      id: d.id,
      userId: d.user_id,
      userName: d.user_name,
      userPhone: d.user_phone || d.player_phone,
      telegramUsername: d.telegram_username,
      amount: parseFloat(d.amount),
      paymentMethod: d.payment_method,
      playerPhone: d.player_phone,
      transactionRef: d.transaction_ref,
      receiptImage: d.has_receipt ? `/api/admin/deposits/${d.id}/receipt` : null,
      status: d.status,
      adminNotes: d.admin_notes,
      reviewedAt: d.reviewed_at,
      createdAt: d.created_at,
      userLifetimeDeposits: parseFloat(d.user_lifetime_deposits || 0),
      userLifetimeWithdrawals: parseFloat(d.user_lifetime_withdrawals || 0)
    }));

    return res.json({ success: true, deposits: formatted });
  } catch (error: any) {
    console.error('❌ [Admin Deposits Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve deposits' });
  }
});

/**
 * Stream Single Deposit Receipt Image On-Demand
 * Eliminates multi-megabyte payload bloat from deposit list queries.
 */
router.get('/deposits/:id/receipt', async (req, res) => {
  try {
    const depositId = req.params.id;

    // UUID format validation guard
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(depositId)) {
      return res.status(400).send('Invalid receipt ID');
    }

    const receiptRes = await query(
      'SELECT receipt_image FROM deposit_requests WHERE id = $1',
      [depositId]
    );

    if (receiptRes.rows.length === 0 || !receiptRes.rows[0].receipt_image) {
      return res.status(404).send('Receipt not found');
    }

    const rawData = receiptRes.rows[0].receipt_image.trim();
    if (rawData.startsWith('[ARCHIVED')) {
      return res.status(404).send('Receipt image has been archived');
    }

    // Case 1: External URL
    if (rawData.startsWith('http://') || rawData.startsWith('https://')) {
      return res.redirect(rawData);
    }

    // Case 2: Data URI (e.g. data:image/jpeg;base64,...)
    const dataUriMatch = rawData.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/s);
    if (dataUriMatch) {
      const mimeSubtype = dataUriMatch[1].toLowerCase();
      const base64Data = dataUriMatch[2];
      const buffer = Buffer.from(base64Data, 'base64');
      const contentType = mimeSubtype === 'jpg' ? 'image/jpeg' : `image/${mimeSubtype}`;

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.end(buffer);
    }

    // Case 3: Raw base64 string
    const buffer = Buffer.from(rawData, 'base64');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.end(buffer);
  } catch (error: any) {
    console.error('❌ [Receipt Stream Error]:', error);
    return res.status(500).send('Failed to stream receipt');
  }
});

/**
 * Approve Deposit & Credit User Balance Atomically
 */
router.post('/deposits/:id/approve', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const depositId = req.params.id;
    const adminId = req.user!.id;

    const result = await withTransaction(async (client) => {
      // 1. Lock deposit row
      const depRes = await client.query(
        'SELECT id, user_id, amount, payment_method, transaction_ref, status FROM deposit_requests WHERE id = $1 FOR UPDATE',
        [depositId]
      );

      if (depRes.rows.length === 0) {
        throw new Error('Deposit request not found.');
      }

      const deposit = depRes.rows[0];
      if (deposit.status !== 'pending') {
        throw new Error(`Deposit has already been ${deposit.status}.`);
      }

      const amount = parseFloat(deposit.amount);

      // 2. Lock and credit player's wallet
      const walletRes = await client.query(
        'SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE',
        [deposit.user_id]
      );

      if (walletRes.rows.length === 0) {
        throw new Error('Player wallet not found.');
      }

      const currentBalance = parseFloat(walletRes.rows[0].balance);
      const newBalance = currentBalance + amount;

      await client.query(
        'UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2',
        [newBalance, deposit.user_id]
      );

      // 3. Mark deposit approved and flag user as verified depositor
      await client.query(
        `UPDATE deposit_requests 
         SET status = 'approved', reviewed_by = $1, reviewed_at = NOW() 
         WHERE id = $2`,
        [adminId, depositId]
      );

      await client.query(
        'UPDATE users SET has_deposited = TRUE WHERE id = $1',
        [deposit.user_id]
      );

      // 4. Create completed transaction in ledger
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES ($1, 'deposit', $2, $3, $4, 'completed', $5, $6)`,
        [
          deposit.user_id,
          amount,
          newBalance,
          deposit.transaction_ref,
          deposit.payment_method,
          `Deposit approved via ${deposit.payment_method} (${deposit.transaction_ref})`
        ]
      );

      // 4b. Coin Earning Engine: 1.5x Coins per Eligible Deposit ETB (50 ETB -> 75 coins)
      try {
        await coinService.awardCoinsForDeposit(deposit.user_id, amount, deposit.transaction_ref, client);
      } catch (coinErr) {
        console.error('⚠️ [Admin Approve Deposit] Failed to award coins:', coinErr);
      }

      // 5. One-Time 10% Referral Bonus (Friend's 1st Approved Deposit)
      let referralBonusPaid = false;
      let referrerId: string | null = null;
      let referralBonusAmount = 0;

      // Verify this is the user's first approved deposit ever
      const prevDepCheck = await client.query(
        `SELECT COUNT(*) as count FROM deposit_requests WHERE user_id = $1 AND status = 'approved' AND id != $2`,
        [deposit.user_id, depositId]
      );
      const isFirstApprovedDeposit = parseInt(prevDepCheck.rows[0]?.count || '0', 10) === 0;

      if (isFirstApprovedDeposit) {
        // Look up pending referral record
        const refRes = await client.query(
          `SELECT id, referrer_id 
           FROM referrals 
           WHERE referred_user_id = $1 AND status = 'pending_deposit'
           LIMIT 1`,
          [deposit.user_id]
        );

        if (refRes.rows.length > 0) {
          const refRecord = refRes.rows[0];
          referrerId = refRecord.referrer_id;
          // Query dynamic referral bonus settings from bonus_reward_settings
          const refSettingsRes = await client.query(
            `SELECT ref_bonus_enabled, ref_bonus_percent, ref_min_deposit, ref_max_cap FROM bonus_reward_settings WHERE id = 1`
          );
          const refSettings = refSettingsRes.rows[0];
          const isRefEnabled = refSettings ? refSettings.ref_bonus_enabled !== false : true;
          const refPercent = refSettings ? parseFloat(refSettings.ref_bonus_percent || '10') : 10;
          const refMinDeposit = refSettings ? parseFloat(refSettings.ref_min_deposit || '50') : 50;
          const refMaxCap = refSettings ? parseFloat(refSettings.ref_max_cap || '500') : 500;

          if (isRefEnabled && amount >= refMinDeposit) {
            referralBonusAmount = Math.min(refMaxCap, Math.round(amount * (refPercent / 100) * 100) / 100);
          } else {
            referralBonusAmount = 0;
          }

          if (referralBonusAmount > 0 && referrerId) {
            // Credit referrer's BONUS wallet (for gameplay only, non-withdrawable directly)
            await client.query(
              `UPDATE wallets 
               SET bonus = bonus + $1, updated_at = NOW() 
               WHERE user_id = $2`,
              [referralBonusAmount, referrerId]
            );

            // Record transaction in ledger
            const refBonusRef = `REF-BONUS-${Date.now().toString().slice(-6)}`;
            await client.query(
              `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
               VALUES ($1, 'bonus', $2, (SELECT bonus FROM wallets WHERE user_id = $1), $3, 'completed', 'referral_reward', $4)`,
              [
                referrerId,
                referralBonusAmount,
                refBonusRef,
                `Referral Bonus (${refPercent}% of friend's 1st deposit of ${amount.toFixed(2)} ETB) - Game Play Bonus`
              ]
            );

            // Mark referral as rewarded (ensures one-time bonus guarantee)
            await client.query(
              `UPDATE referrals 
               SET status = 'rewarded', deposit_amount = $1, reward_amount = $2, rewarded_at = NOW() 
               WHERE id = $3`,
              [amount, referralBonusAmount, refRecord.id]
            );

            referralBonusPaid = true;
            console.log(`🎁 [Referral Bonus] Credited ${refPercent}% (${referralBonusAmount} ETB) bonus to referrer ${referrerId}`);
          }
        }
      }

      return {
        userId: deposit.user_id,
        amount,
        newBalance,
        ref: deposit.transaction_ref,
        referralBonusPaid,
        referrerId,
        referralBonusAmount
      };
    });

    // Instantly unlock normal win probability in game engine
    gameEngine.markUserAsDeposited(result.userId);

    // Notify the depositing user in real-time over WebSocket
    io.emit(`user_${result.userId}_balance`, {
      type: 'deposit_approved',
      amount: result.amount,
      newBalance: result.newBalance,
      reference: result.ref
    });

    io.emit(`user_${result.userId}_deposit_approved`, {
      requestId: depositId,
      amount: result.amount,
      newBalance: result.newBalance,
      transactionCode: result.ref,
      agentDisplayName: 'Sonic Official Cashier'
    });

    io.emit('user_balance_updated', {
      userId: result.userId,
      amount: result.amount,
      newBalance: result.newBalance,
      balance: result.newBalance,
      type: 'deposit_credited'
    });

    // If a referral bonus was awarded, notify the referrer in real-time!
    if (result.referralBonusPaid && result.referrerId) {
      io.emit(`user_${result.referrerId}_balance`, {
        type: 'referral_bonus_credited',
        bonusAmount: result.referralBonusAmount
      });
      io.emit('user_balance_updated', {
        userId: result.referrerId
      });
    }

    // Broadcast generic update for admin dashboard
    io.emit('deposit_status_updated', { id: depositId, status: 'approved' });

    return res.json({
      success: true,
      message: `Deposit of ${result.amount} ETB successfully approved.${result.referralBonusPaid ? ` (10% Referral bonus of ${result.referralBonusAmount} ETB credited to referrer)` : ''}`,
      newBalance: result.newBalance
    });
  } catch (error: any) {
    console.error('❌ [Admin Approve Deposit Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Deposit approval failed' });
  }
});

/**
 * Reject Deposit Request
 */
router.post('/deposits/:id/reject', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const depositId = req.params.id;
    const adminId = req.user!.id;
    const { reason } = req.body;

    const depRes = await query(
      'SELECT id, user_id, amount, payment_method, transaction_ref, status FROM deposit_requests WHERE id = $1',
      [depositId]
    );
    if (depRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Deposit request not found.' });
    }

    const deposit = depRes.rows[0];
    if (deposit.status !== 'pending') {
      return res.status(400).json({ success: false, error: `Deposit has already been ${deposit.status}.` });
    }

    await query(
      `UPDATE deposit_requests 
       SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW(), admin_notes = $2 
       WHERE id = $3`,
      [adminId, reason || 'Transaction could not be verified by Cashier', depositId]
    );

    const rejectionMsg = reason || 'Transaction could not be verified by Cashier';
    io.emit('deposit_status_updated', { id: depositId, status: 'rejected' });
    io.emit(`user_${deposit.user_id}_deposit_rejected`, {
      requestId: depositId,
      reason: rejectionMsg,
      agentDisplayName: 'Sonic Official Cashier'
    });
    io.emit('user_balance_updated', { userId: deposit.user_id });
    io.emit(`user_${deposit.user_id}_balance`, { type: 'deposit_rejected', userId: deposit.user_id });

    return res.json({ success: true, message: 'Deposit request rejected.' });
  } catch (error: any) {
    console.error('❌ [Admin Reject Deposit Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to reject deposit' });
  }
});

/**
 * Get All Withdrawal Requests
 */
router.get('/withdrawals', requireAdmin, async (_req, res) => {
  try {
    const withdrawRes = await query(`
      SELECT 
        w.*, 
        u.full_name as user_name, 
        u.phone as user_phone, 
        u.telegram_username,
        COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = w.user_id AND status = 'approved'), 0) as user_lifetime_deposits,
        COALESCE((SELECT SUM(amount) FROM withdrawal_requests WHERE user_id = w.user_id AND status = 'approved'), 0) as user_lifetime_withdrawals
      FROM withdrawal_requests w
      JOIN users u ON w.user_id = u.id
      ORDER BY w.created_at DESC
      LIMIT 100
    `);

    const formatted = withdrawRes.rows.map(w => ({
      id: w.id,
      userId: w.user_id,
      userName: w.user_name,
      userPhone: w.user_phone || w.account_phone,
      telegramUsername: w.telegram_username,
      amount: parseFloat(w.amount),
      paymentMethod: w.payment_method,
      accountPhone: w.account_phone,
      accountName: w.account_name,
      status: w.status,
      reviewedAt: w.reviewed_at,
      createdAt: w.created_at,
      userLifetimeDeposits: parseFloat(w.user_lifetime_deposits || 0),
      userLifetimeWithdrawals: parseFloat(w.user_lifetime_withdrawals || 0)
    }));

    return res.json({ success: true, withdrawals: formatted });
  } catch (error: any) {
    console.error('❌ [Admin Withdrawals Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve withdrawals' });
  }
});

/**
 * Approve/Complete Withdrawal
 */
router.post('/withdrawals/:id/approve', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const withdrawalId = req.params.id;
    const adminId = req.user!.id;

    const wRes = await query(
      `UPDATE withdrawal_requests 
       SET status = 'approved', reviewed_by = $1, reviewed_at = NOW() 
       WHERE id = $2
       RETURNING user_id, amount`,
      [adminId, withdrawalId]
    );

    if (wRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Withdrawal request not found.' });
    }

    const w = wRes.rows[0];
    const walRes = await query('SELECT balance FROM wallets WHERE user_id = $1', [w.user_id]);
    const currentBal = parseFloat(walRes.rows[0]?.balance || '0');

    io.emit('withdrawal_status_updated', { id: withdrawalId, status: 'approved' });
    io.emit(`user_${w.user_id}_withdrawal_approved`, {
      requestId: withdrawalId,
      amount: parseFloat(w.amount),
      newBalance: currentBal,
      balance: currentBal,
      agentDisplayName: 'Sonic Official Cashier'
    });
    io.emit('user_balance_updated', {
      userId: w.user_id,
      newBalance: currentBal,
      balance: currentBal,
      type: 'withdrawal_settled'
    });
    io.emit(`user_${w.user_id}_balance`, {
      userId: w.user_id,
      newBalance: currentBal,
      balance: currentBal,
      type: 'withdrawal_settled'
    });

    return res.json({ success: true, message: 'Withdrawal marked as completed/sent.' });
  } catch (error: any) {
    console.error('❌ [Admin Approve Withdrawal Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to approve withdrawal' });
  }
});

/**
 * Reject Withdrawal and Refund Balance to User's Wallet
 */
router.post('/withdrawals/:id/reject', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const withdrawalId = req.params.id;
    const adminId = req.user!.id;
    const { reason } = req.body;

    const result = await withTransaction(async (client) => {
      // 1. Try finding in standard withdrawal_requests
      const wRes = await client.query(
        'SELECT * FROM withdrawal_requests WHERE id = $1 FOR UPDATE',
        [withdrawalId]
      );

      if (wRes.rows.length > 0) {
        const withdrawal = wRes.rows[0];
        if (withdrawal.status !== 'pending') {
          throw new Error(`Withdrawal has already been ${withdrawal.status}.`);
        }

        const amount = parseFloat(withdrawal.amount);

        // Refund balance to user
        const walletRes = await client.query(
          'SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE',
          [withdrawal.user_id]
        );

        const currentBalance = parseFloat(walletRes.rows[0].balance);
        const newBalance = currentBalance + amount;

        await client.query(
          'UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2',
          [newBalance, withdrawal.user_id]
        );

        const rejectionReason = reason || 'Invalid account details';
        const adminName = req.user?.fullName || 'Superadmin';

        // Mark rejected
        await client.query(
          `UPDATE withdrawal_requests 
           SET status = 'rejected', 
               reviewed_by = $1, 
               reviewed_by_name = $2,
               rejection_reason = $3,
               admin_note = $4,
               reviewed_at = NOW() 
           WHERE id = $5`,
          [adminId, adminName, rejectionReason, rejectionReason, withdrawalId]
        );

        // Update pending ledger entry
        await client.query(`
          UPDATE wallet_transactions
          SET status = 'rejected'
          WHERE user_id = $1 AND type = 'withdrawal' AND status = 'pending' AND amount = $2
        `, [withdrawal.user_id, amount]);

        // Record refund in ledger
        await client.query(
          `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
           VALUES ($1, 'refund', $2, $3, $4, 'completed', $5, $6)`,
          [
            withdrawal.user_id,
            amount,
            newBalance,
            `REFUND-WD-${Date.now().toString().slice(-6)}`,
            withdrawal.payment_method,
            `Withdrawal rejected: ${rejectionReason}. Funds refunded.`
          ]
        );

        return {
          userId: withdrawal.user_id,
          amount,
          newBalance
        };
      }

      // 2. Fallback: Check P2P agent_withdrawal_requests
      const awRes = await client.query(
        'SELECT * FROM agent_withdrawal_requests WHERE id = $1 FOR UPDATE',
        [withdrawalId]
      );

      if (awRes.rows.length === 0) {
        throw new Error('Withdrawal request not found.');
      }

      const awReq = awRes.rows[0];
      if (awReq.status !== 'pending') {
        throw new Error(`Agent withdrawal has already been ${awReq.status}.`);
      }

      const p2pAmount = parseFloat(awReq.amount);

      // Refund balance to player
      const pWalletRes = await client.query(
        'SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE',
        [awReq.player_id]
      );

      const pCurrentBal = parseFloat(pWalletRes.rows[0].balance);
      const pNewBal = pCurrentBal + p2pAmount;

      await client.query(
        'UPDATE wallets SET balance = $1, updated_at = NOW() WHERE user_id = $2',
        [pNewBal, awReq.player_id]
      );

      const p2pReason = reason || 'Declined by platform compliance';

      // Mark agent withdrawal rejected
      await client.query(
        `UPDATE agent_withdrawal_requests 
         SET status = 'rejected', rejection_reason = $1, resolved_at = NOW() 
         WHERE id = $2`,
        [p2pReason, withdrawalId]
      );

      // Update pending ledger entry
      await client.query(`
        UPDATE wallet_transactions
        SET status = 'rejected'
        WHERE user_id = $1 AND type = 'withdrawal' AND status = 'pending' AND amount = $2
      `, [awReq.player_id, p2pAmount]);

      // Record refund in ledger
      await client.query(
        `INSERT INTO wallet_transactions (user_id, type, amount, balance_after, reference_code, status, payment_method, description)
         VALUES ($1, 'refund', $2, $3, $4, 'completed', $5, $6)`,
        [
          awReq.player_id,
          p2pAmount,
          pNewBal,
          `REFUND-P2P-${Date.now().toString().slice(-6)}`,
          awReq.payout_method,
          `Agent withdrawal rejected: ${p2pReason}. Funds refunded.`
        ]
      );

      return {
        userId: awReq.player_id,
        amount: p2pAmount,
        newBalance: pNewBal
      };
    });

    // Notify user over WebSocket
    io.emit(`user_${result.userId}_balance`, {
      type: 'withdrawal_refunded',
      amount: result.amount,
      newBalance: result.newBalance,
      balance: result.newBalance
    });

    io.emit('user_balance_updated', {
      userId: result.userId,
      amount: result.amount,
      newBalance: result.newBalance,
      balance: result.newBalance,
      type: 'withdrawal_refunded'
    });

    io.emit(`user_${result.userId}_withdrawal_rejected`, {
      requestId: withdrawalId,
      reason: reason || 'Invalid account details',
      newBalance: result.newBalance,
      amount: result.amount,
      agentDisplayName: 'Sonic Official Cashier'
    });

    io.emit('withdrawal_status_updated', { id: withdrawalId, status: 'rejected' });

    return res.json({ success: true, message: 'Withdrawal rejected and amount refunded to user wallet.' });
  } catch (error: any) {
    console.error('❌ [Admin Reject Withdrawal Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to reject withdrawal' });
  }
});

/**
 * Platform Analytics & Real-Time Stats
 */
router.get('/stats', requireAdmin, async (_req, res) => {
  try {
    const [
      userCountRes,
      depositSumRes,
      withdrawSumRes,
      roundsStatsRes,
      bingoWinRes,
      kenoStatsRes,
      netCashRes,
      jackpotPoolRes,
      jackpotPaidRes,
      agentStatsRes,
      playerWalletRes,
      weeklyRevenueRes
    ] = await Promise.all([
      query(
        `SELECT COUNT(*) as count FROM users WHERE role = 'player' AND ${realPlayerSql('users')}`
      ),
      query(
        `SELECT
           COALESCE((
             SELECT SUM(dr.amount) FROM deposit_requests dr
             JOIN users u ON dr.user_id = u.id
             WHERE dr.status = 'approved' AND ${nonTestUserSql('u')}
           ), 0) +
           COALESCE((
             SELECT SUM(adr.amount) FROM agent_deposit_requests adr
             JOIN users u ON adr.player_id = u.id
             WHERE adr.status = 'approved' AND ${nonTestUserSql('u')}
           ), 0) as total`
      ),
      query(
        `SELECT
           COALESCE((
             SELECT SUM(wr.amount) FROM withdrawal_requests wr
             JOIN users u ON wr.user_id = u.id
             WHERE wr.status = 'approved' AND ${nonTestUserSql('u')}
           ), 0) +
           COALESCE((
             SELECT SUM(awr.amount) FROM agent_withdrawal_requests awr
             JOIN users u ON awr.player_id = u.id
             WHERE awr.status IN ('approved', 'completed') AND ${nonTestUserSql('u')}
           ), 0) as total`
      ),
      query(`
        SELECT 
          (SELECT COUNT(*) FROM game_rounds) as total_games_played,
          (SELECT COUNT(*) FROM game_rounds WHERE started_at >= CURRENT_DATE) as today_games_played,
          COALESCE(SUM(gt.cash_amount) FILTER (WHERE gt.status NOT IN ('cancelled', 'refunded')), 0) as bingo_cash_staked,
          COALESCE(SUM(gt.bonus_amount) FILTER (WHERE gt.status NOT IN ('cancelled', 'refunded')), 0) as bingo_bonus_staked,
          COALESCE(SUM(
            CASE WHEN gt.status NOT IN ('cancelled', 'refunded') AND COALESCE(gr.platform_fee, 0) > 0
              THEN ROUND(gt.cash_amount * 0.20, 2)
              ELSE 0
            END
          ), 0) as total_house_revenue,
          COALESCE(SUM(
            CASE WHEN gt.created_at >= CURRENT_DATE AND gt.status NOT IN ('cancelled', 'refunded') AND COALESCE(gr.platform_fee, 0) > 0
              THEN ROUND(gt.cash_amount * 0.20, 2)
              ELSE 0
            END
          ), 0) as today_house_revenue
        FROM game_tickets gt
        JOIN users u ON gt.user_id = u.id
        LEFT JOIN game_rounds gr ON gt.round_id = gr.id
        WHERE ${realPlayerSql('u')}
      `),
      query(`
        SELECT COALESCE(SUM(wt.amount), 0) as bingo_real_payouts
        FROM wallet_transactions wt
        JOIN users u ON wt.user_id = u.id
        WHERE ${realPlayerSql('u')}
          AND wt.type = 'win'
          AND (wt.reference_code LIKE 'WIN-ARENA-%' OR (wt.description ILIKE '%Bingo%' AND wt.description NOT ILIKE '%Keno%'))
      `),
      query(`
        SELECT
          COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.is_bonus = FALSE), 0) as keno_cash_staked,
          COALESCE(SUM(kt.payout_amount) FILTER (WHERE kt.is_bonus = FALSE), 0) as keno_cash_payouts,
          COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.is_bonus = TRUE), 0) as keno_bonus_staked
        FROM keno_tickets kt
        JOIN users u ON kt.user_id = u.id
        WHERE ${realPlayerSql('u')}
      `),
      query(`
        SELECT 
          COALESCE(SUM(amount) FILTER (WHERE wt.type = 'bet'), 0) -
          COALESCE(SUM(amount) FILTER (WHERE wt.type = 'win'), 0) -
          COALESCE(SUM(amount) FILTER (WHERE wt.type = 'refund'), 0) as today_net_cash_profit
        FROM wallet_transactions wt
        JOIN users u ON wt.user_id = u.id
        WHERE wt.created_at >= CURRENT_DATE
          AND u.role = 'player'
          AND ${realPlayerSql('u')}
      `),
      query("SELECT COALESCE(SUM(balance), 0) as total_jackpot_pool FROM jackpot_pool"),
      query("SELECT COALESCE(SUM(amount), 0) as total_jackpot_paid FROM jackpot_winners"),
      query(`
        SELECT 
          COUNT(*) as total_agents,
          COALESCE(SUM(wallet_balance), 0) as total_agent_balance,
          COUNT(*) FILTER (WHERE status = 'active') as active_agents
        FROM agent_profiles
      `),
      query(`
        SELECT
          COALESCE(SUM(w.balance), 0) as player_cash_float,
          COALESCE(SUM(w.bonus), 0) as player_bonus_float
        FROM wallets w
        JOIN users u ON w.user_id = u.id
        WHERE u.role = 'player' AND ${realPlayerSql('u')}
      `),
      query(`
        WITH daily_bingo_fee AS (
          SELECT
            DATE(gt.created_at) as dt,
            COALESCE(SUM(
              CASE WHEN gt.status NOT IN ('cancelled', 'refunded') AND COALESCE(gr.platform_fee, 0) > 0
                THEN ROUND(gt.cash_amount * 0.20, 2)
                ELSE 0
              END
            ), 0) as bingo_rev
          FROM game_tickets gt
          JOIN users u ON gt.user_id = u.id
          LEFT JOIN game_rounds gr ON gt.round_id = gr.id
          WHERE gt.created_at >= CURRENT_DATE - INTERVAL '6 days'
            AND ${realPlayerSql('u')}
          GROUP BY DATE(gt.created_at)
        ),
        daily_keno_rev AS (
          SELECT
            DATE(kt.created_at) as dt,
            COALESCE(SUM(kt.bet_amount) FILTER (WHERE kt.is_bonus = FALSE), 0) -
            COALESCE(SUM(kt.payout_amount) FILTER (WHERE kt.is_bonus = FALSE), 0) as keno_rev
          FROM keno_tickets kt
          JOIN users u ON kt.user_id = u.id
          WHERE kt.created_at >= CURRENT_DATE - INTERVAL '6 days'
            AND ${realPlayerSql('u')}
          GROUP BY DATE(kt.created_at)
        )
        SELECT 
          TO_CHAR(d::date, 'Dy') as day_name,
          TO_CHAR(d::date, 'YYYY-MM-DD') as round_date,
          COALESCE(dbf.bingo_rev, 0) + COALESCE(dkr.keno_rev, 0) as daily_revenue
        FROM generate_series(CURRENT_DATE - INTERVAL '6 days', CURRENT_DATE, '1 day'::interval) d
        LEFT JOIN daily_bingo_fee dbf ON dbf.dt = d::date
        LEFT JOIN daily_keno_rev dkr ON dkr.dt = d::date
        ORDER BY d::date ASC
      `)
    ]);

    const rStats = roundsStatsRes.rows[0] || {};
    const kStats = kenoStatsRes.rows[0] || {};
    const netCash = parseFloat(netCashRes.rows[0]?.today_net_cash_profit || '0');
    const aStats = agentStatsRes.rows[0] || {};
    const pwStats = playerWalletRes.rows[0] || {};
    const totalDeposits = parseFloat(depositSumRes.rows[0]?.total || '0');
    const totalWithdrawals = parseFloat(withdrawSumRes.rows[0]?.total || '0');
    const bingoCashStaked = parseFloat(rStats.bingo_cash_staked || '0');
    const bingoBonusStaked = parseFloat(rStats.bingo_bonus_staked || '0');
    const bingoRealPayouts = parseFloat(bingoWinRes.rows[0]?.bingo_real_payouts || '0');
    const kenoCashStaked = parseFloat(kStats.keno_cash_staked || '0');
    const kenoCashPayouts = parseFloat(kStats.keno_cash_payouts || '0');
    const kenoBonusStaked = parseFloat(kStats.keno_bonus_staked || '0');

    const bingoCashProfit = Number((bingoCashStaked - bingoRealPayouts).toFixed(2));
    const kenoCashProfit = Number((kenoCashStaked - kenoCashPayouts).toFixed(2));
    const realCashGamingProfit = Number((bingoCashProfit + kenoCashProfit).toFixed(2));
    const netPlatformCashProfit = Number((totalDeposits - totalWithdrawals).toFixed(2));

    return res.json({
      success: true,
      stats: {
        totalPlayers: parseInt(userCountRes.rows[0]?.count || '0', 10),
        totalDeposits,
        totalWithdrawals,
        netPlatformCashProfit,
        realCashGamingProfit,
        bingoCashProfit,
        kenoCashProfit,
        bonusBingoTurnover: bingoBonusStaked,
        bonusKenoTurnover: kenoBonusStaked,
        totalGamesPlayed: parseInt(rStats.total_games_played || '0', 10),
        todayGamesPlayed: parseInt(rStats.today_games_played || '0', 10),
        totalHouseRevenue: parseFloat(rStats.total_house_revenue || '0'),
        todayHouseRevenue: parseFloat(rStats.today_house_revenue || '0'),
        todayNetCashProfit: netCash,
        totalJackpotPool: parseFloat(jackpotPoolRes.rows[0]?.total_jackpot_pool || '0'),
        totalJackpotPaid: parseFloat(jackpotPaidRes.rows[0]?.total_jackpot_paid || '0'),
        defaultCommissionRate: 20,
        totalAgents: parseInt(aStats.total_agents || '0', 10),
        totalAgentBalance: parseFloat(aStats.total_agent_balance || '0'),
        activeAgentsCount: parseInt(aStats.active_agents || '0', 10),
        playerCashFloat: parseFloat(pwStats.player_cash_float || '0'),
        playerBonusFloat: parseFloat(pwStats.player_bonus_float || '0'),
        weeklyRevenue: weeklyRevenueRes.rows.map(r => ({
          day: r.day_name,
          date: r.round_date,
          revenue: parseFloat(r.daily_revenue || '0')
        }))
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Stats Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve stats' });
  }
});

/**
 * Registered Bot Player Accounts Desk (Dedicated Admin Management)
 */
router.get('/bot-users', requireAdmin, async (_req, res) => {
  try {
    const botsRes = await query(`
      SELECT 
        u.id,
        u.full_name as name,
        COALESCE(u.phone, '0912345678') as phone,
        COALESCE(w.balance, 0.00) as balance,
        COALESCE(w.bonus, 0.00) as bonus,
        u.status,
        u.created_at as "createdAt",
        (SELECT COUNT(*) FROM wallet_transactions WHERE user_id = u.id AND type = 'win') as "totalWins",
        COALESCE((SELECT SUM(amount) FROM wallet_transactions WHERE user_id = u.id AND type = 'win'), 0) as "totalWonAmount"
      FROM users u
      LEFT JOIN wallets w ON u.id = w.user_id
      WHERE u.is_bot = true
      ORDER BY u.created_at ASC
    `);

    const formatted = botsRes.rows.map(b => ({
      id: b.id,
      name: b.name,
      phone: b.phone,
      balance: parseFloat(b.balance),
      bonus: parseFloat(b.bonus),
      status: b.status,
      totalWins: parseInt(b.totalWins || '0', 10),
      totalWonAmount: parseFloat(b.totalWonAmount || '0'),
      createdAt: b.createdAt
    }));

    return res.json({ success: true, bots: formatted, count: formatted.length });
  } catch (error: any) {
    console.error('❌ [Admin Bot Users Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bot users' });
  }
});

/**
 * GET /api/admin/bot-players
 * Real-time Ethiopian Standby Bot Roster & Live Room 10 Telemetry
 * Zero mock, zero seed: merges 200 authentic profiles with live engine room state and Neon DB wins.
 */
router.get('/bot-players', requireAdmin, async (req, res) => {
  try {
    const room10 = gameEngine.getRoom('room-10');
    const activeBotMap = new Map<string, { cartelaId: number; roundNumber: number }>();

    if (room10 && Array.isArray(room10.opponentCards)) {
      for (const opp of room10.opponentCards) {
        if (opp && opp.botUserId) {
          activeBotMap.set(opp.botUserId, {
            cartelaId: opp.cartelaId,
            roundNumber: room10.roundNumber
          });
        }
      }
    }

    // Query Neon DB for real bot wins recorded in game_rounds
    const roundWinsRes = await query(`
      SELECT winner_user_ids, winner_names, winner_payout, created_at
      FROM game_rounds
      WHERE room_id = 'room-10' AND jsonb_array_length(winner_user_ids) > 0
      ORDER BY created_at DESC
      LIMIT 500
    `);

    const winsByBot: Record<string, { winsCount: number; wonAmount: number }> = {};
    let totalBotWins = 0;
    let totalBotWonAmount = 0;

    for (const row of roundWinsRes.rows) {
      let userIds: string[] = [];
      if (Array.isArray(row.winner_user_ids)) {
        userIds = row.winner_user_ids;
      } else if (typeof row.winner_user_ids === 'string') {
        try {
          userIds = JSON.parse(row.winner_user_ids);
        } catch {}
      }

      const payoutPerWinner = parseFloat(row.winner_payout || '0') / Math.max(userIds.length, 1);

      for (const uid of userIds) {
        if (typeof uid === 'string' && uid.startsWith('bot_standby_')) {
          totalBotWins++;
          totalBotWonAmount += payoutPerWinner;
          if (!winsByBot[uid]) {
            winsByBot[uid] = { winsCount: 0, wonAmount: 0 };
          }
          winsByBot[uid].winsCount += 1;
          winsByBot[uid].wonAmount += payoutPerWinner;
        }
      }
    }

    // Calculate current Ethiopian hourly schedule window
    const now = new Date();
    const bounds = getRoom10HourlyBounds(now);
    const targetBots = calculateRoom10TargetBots(room10?.dynamicBotTarget, now);

    // Map the 200 authentic Ethiopian bot profiles
    const allBots = ETHIOPIAN_200_BOT_ROSTER.map((b, idx) => {
      const isSeated = activeBotMap.has(b.id);
      const seatedInfo = activeBotMap.get(b.id);
      const winData = winsByBot[b.id] || { winsCount: 0, wonAmount: 0 };

      return {
        id: b.id,
        botCode: `BOT-${String(idx + 1).padStart(3, '0')}`,
        name: b.name,
        phone: b.phone,
        gender: b.gender || (idx % 3 === 0 ? 'female' : 'male'),
        status: isSeated ? 'Active in Room 10' : 'Standby Pool',
        isSeated,
        activeCartelaId: seatedInfo?.cartelaId ?? null,
        activeRoundNumber: seatedInfo?.roundNumber ?? null,
        totalWins: winData.winsCount,
        totalWonAmount: Math.round(winData.wonAmount * 100) / 100,
        source: 'Standby Pool (Room 10)',
        joinedAt: 'Living Engine Sync',
        lastActive: isSeated ? 'Active Now' : 'Standby'
      };
    });

    const search = (req.query.search as string || '').trim().toLowerCase();
    const filter = (req.query.filter as string || 'all').toLowerCase();

    let filtered = allBots;
    if (filter === 'active') {
      filtered = filtered.filter(b => b.isSeated);
    } else if (filter === 'top-winners') {
      filtered = filtered.filter(b => b.totalWins > 0);
    } else if (filter === 'female') {
      filtered = filtered.filter(b => b.gender === 'female');
    } else if (filter === 'male') {
      filtered = filtered.filter(b => b.gender === 'male');
    }

    if (search) {
      filtered = filtered.filter(b =>
        b.name.toLowerCase().includes(search) ||
        b.phone.includes(search) ||
        b.id.toLowerCase().includes(search) ||
        b.botCode.toLowerCase().includes(search)
      );
    }

    const femaleCount = ETHIOPIAN_200_BOT_ROSTER.filter(b => b.gender === 'female').length;
    const maleCount = ETHIOPIAN_200_BOT_ROSTER.length - femaleCount;

    const stats = {
      totalBots: ETHIOPIAN_200_BOT_ROSTER.length,
      activeInRoom: activeBotMap.size,
      scheduleRange: `${bounds.minBots} - ${bounds.maxBots} Bots`,
      scheduleWindowLabel: bounds.windowLabelEnglish,
      scheduleWindowAmharic: bounds.windowLabelAmharic,
      isSleepMode: bounds.isSleepMode,
      targetBots,
      femaleCount,
      maleCount,
      totalBotWins,
      totalBotWonAmount: Math.round(totalBotWonAmount * 100) / 100
    };

    return res.json({
      success: true,
      stats,
      totalCount: filtered.length,
      bots: filtered
    });
  } catch (error: any) {
    console.error('❌ [Admin Bot Players Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bot players' });
  }
});

/**
 * Auto-Replenish House Bot Accounts to 500 ETB
 */
router.post('/bot-users/replenish', requireAdmin, async (_req, res) => {
  try {
    await query(`
      UPDATE wallets 
      SET balance = 500.00, updated_at = NOW() 
      WHERE user_id IN (SELECT id FROM users WHERE is_bot = true) AND balance < 50.00
    `);
    return res.json({ success: true, message: 'All low bot balances replenished to 500.00 ETB' });
  } catch (error: any) {
    console.error('❌ [Admin Replenish Bots Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to replenish bots' });
  }
});

/**
 * Get Live Fairness & Win Rate Engine Configuration
 */
router.get('/fairness-config', requireAdmin, async (_req, res) => {
  try {
    const config = gameEngine.getFairnessConfig();
    return res.json({ success: true, config });
  } catch (error: any) {
    console.error('❌ [Admin Fairness Config GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve fairness config' });
  }
});

/**
 * Update Fairness & Win Rate Engine Configuration
 */
router.post('/fairness-config', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { ownerWinRate, botWinRate, roomCapacity } = req.body;
    gameEngine.setFairnessConfig({
      ownerWinRate: typeof ownerWinRate === 'number' ? ownerWinRate : undefined,
      botWinRate: typeof botWinRate === 'number' ? botWinRate : undefined,
      roomCapacity: typeof roomCapacity === 'number' ? roomCapacity : undefined
    });
    return res.json({ success: true, config: gameEngine.getFairnessConfig() });
  } catch (error: any) {
    console.error('❌ [Admin Fairness Config POST Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update fairness config' });
  }
});

/**
 * GET /api/admin/bot-config
 * Returns current standby bot configuration (0-50), living clock state, and live Room 10 telemetry
 */
router.get('/bot-config', requireAdmin, async (_req, res) => {
  try {
    const botConfig = gameEngine.getBotConfig();
    const room10 = gameEngine.getRoom('room-10');
    const targetBots = calculateRoom10TargetBots(room10?.dynamicBotTarget, new Date());
    const activeBots = room10 ? room10.opponentCards.length : 0;
    const realPlayers = room10 ? room10.realPlayerCount : 0;
    const totalPot = room10 && room10.totalPot > 0 ? room10.totalPot : (activeBots + realPlayers) * 10;
    const winnerPayout = room10 && room10.winnerPayout > 0 ? room10.winnerPayout : Math.floor(totalPot * 0.8);
    const houseFee = room10 && room10.houseFee > 0 ? room10.houseFee : totalPot - winnerPayout;

    return res.json({
      success: true,
      botConfig,
      telemetry: {
        activeBotCount: activeBots,
        roundNumber: room10 ? room10.roundNumber : 1,
        phase: room10 ? room10.phase : 'lobby',
        totalPot,
        winnerPayout,
        houseFee,
        realPlayerCount: realPlayers,
        targetBots: room10?.dynamicBotTarget ?? targetBots,
        waitingForPlayers: room10 ? room10.waitingForPlayers : false
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Bot Config GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve bot config' });
  }
});

/**
 * POST /api/admin/bot-config
 * Updates Room 10 bot pool settings (0 to 50 bots), mode, living clock, etc.
 * Broadcasts bot_config_updated event via Socket.IO
 */
router.post('/bot-config', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { mode, minBots, maxBots, fixedCount, staggeredJoin, livingClock } = req.body;

    // Validate mode if provided
    if (mode !== undefined && !['dynamic', 'fixed', 'disabled'].includes(mode)) {
      return res.status(400).json({ success: false, error: "Invalid mode. Allowed: 'dynamic', 'fixed', 'disabled'" });
    }

    // Validate bounds (0 to 50)
    if (minBots !== undefined && (typeof minBots !== 'number' || minBots < 0 || minBots > 50)) {
      return res.status(400).json({ success: false, error: "minBots must be between 0 and 50" });
    }
    if (maxBots !== undefined && (typeof maxBots !== 'number' || maxBots < 0 || maxBots > 50)) {
      return res.status(400).json({ success: false, error: "maxBots must be between 0 and 50" });
    }
    if (minBots !== undefined && maxBots !== undefined && minBots > maxBots) {
      return res.status(400).json({ success: false, error: "minBots cannot be greater than maxBots" });
    }
    if (fixedCount !== undefined && (typeof fixedCount !== 'number' || fixedCount < 0 || fixedCount > 50)) {
      return res.status(400).json({ success: false, error: "fixedCount must be between 0 and 50" });
    }

    gameEngine.setBotConfig({
      mode,
      minBots,
      maxBots,
      fixedCount,
      staggeredJoin: typeof staggeredJoin === 'boolean' ? staggeredJoin : undefined,
      livingClock: typeof livingClock === 'boolean' ? livingClock : undefined
    });

    const updatedConfig = gameEngine.getBotConfig();
    const room10 = gameEngine.getRoom('room-10');

    // Broadcast update over WebSockets
    io.emit('bot_config_updated', {
      botConfig: updatedConfig,
      roomId: 'room-10',
      activeBotCount: room10 ? room10.opponentCards.length : 0
    });

    return res.json({
      success: true,
      botConfig: updatedConfig,
      telemetry: {
        activeBotCount: room10 ? room10.opponentCards.length : 0,
        roundNumber: room10 ? room10.roundNumber : 1,
        phase: room10 ? room10.phase : 'lobby'
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Bot Config POST Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update bot config' });
  }
});

/**
 * Live Neon PostgreSQL Health & Storage Quota Monitor
 */
router.get('/database-health', requireAdmin, async (_req, res) => {
  try {
    const stats = await getDatabaseStorageStats();
    return res.json({ success: true, stats });
  } catch (error: any) {
    console.error('❌ [Admin DB Health Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to query database health' });
  }
});

/**
 * 1-Click Authoritative Database Snapshot Download (JSON)
 */
router.get('/database-backup', requireAdmin, async (_req, res) => {
  try {
    const backup = await exportDatabaseBackup();
    const filename = `neon-backup-${new Date().toISOString().slice(0, 10)}.json`;

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(JSON.stringify(backup, null, 2));
  } catch (error: any) {
    console.error('❌ [Admin DB Backup Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to generate database backup' });
  }
});

/**
 * Free-Tier Storage Optimizer: Prune Heavy Base64 Receipts Older than 30 Days
 */
router.post('/database-prune', requireAdmin, async (_req, res) => {
  try {
    // Prune base64 receipt screenshots for resolved deposits older than 30 days
    const result = await query(`
      UPDATE deposit_requests
      SET receipt_image = '[ARCHIVED_SAVED_STORAGE]'
      WHERE status IN ('approved', 'rejected')
        AND receipt_image IS NOT NULL
        AND receipt_image NOT LIKE '[ARCHIVED%'
        AND created_at < NOW() - INTERVAL '30 days'
    `);

    const stats = await getDatabaseStorageStats();
    return res.json({
      success: true,
      message: `Pruned base64 receipts from ${result.rowCount} legacy deposits.`,
      prunedCount: result.rowCount,
      stats
    });
  } catch (error: any) {
    console.error('❌ [Admin DB Prune Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to optimize database storage' });
  }
});

/**
 * Progressive Jackpots Desk: View all pools & recent jackpot winners
 */
router.get('/jackpots', requireAdmin, async (_req, res) => {
  try {
    const [poolsRes, winnersRes] = await Promise.all([
      query(`
        SELECT jp.*, gr.name as room_name, gr.stake_amount
        FROM jackpot_pool jp
        LEFT JOIN game_rooms gr ON jp.room_id = gr.id
        ORDER BY jp.room_id
      `),
      query(`
        SELECT jw.*, u.full_name as winner_name, u.phone as winner_phone, gr.name as room_name
        FROM jackpot_winners jw
        JOIN users u ON jw.user_id = u.id
        LEFT JOIN game_rooms gr ON jw.room_id = gr.id
        ORDER BY jw.won_at DESC
        LIMIT 50
      `)
    ]);

    const pools = poolsRes.rows.map(row => {
      const liveRoom = gameEngine.getRoom(row.room_id);
      return {
        ...row,
        liveBalance: liveRoom?.jackpotPoolBalance !== undefined ? liveRoom.jackpotPoolBalance : parseFloat(row.balance || '0')
      };
    });

    return res.json({
      success: true,
      pools,
      winners: winnersRes.rows
    });
  } catch (error: any) {
    console.error('❌ [Admin Jackpots GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve jackpot data' });
  }
});

/**
 * Progressive Jackpots Desk: Admin Seed / Balance Adjustment
 */
router.post('/jackpots/adjust', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { roomId, balance, seedAmount } = req.body;
    if (!roomId) {
      return res.status(400).json({ success: false, error: 'Room ID is required' });
    }

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (typeof balance === 'number' && balance >= 0) {
      updates.push(`balance = $${idx++}`);
      values.push(balance);
    }
    if (typeof seedAmount === 'number' && seedAmount >= 0) {
      updates.push(`seed_amount = $${idx++}`);
      values.push(seedAmount);
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid fields to update' });
    }

    updates.push(`updated_at = NOW()`);
    values.push(roomId);

    const updateQuery = `
      UPDATE jackpot_pool 
      SET ${updates.join(', ')} 
      WHERE room_id = $${idx} 
      RETURNING *
    `;

    const result = await query(updateQuery, values);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Jackpot pool for room not found' });
    }

    // Update in-memory engine pool immediately
    const updatedRow = result.rows[0];
    const liveRoom = gameEngine.getRoom(roomId);
    if (liveRoom && typeof balance === 'number') {
      liveRoom.jackpotPoolBalance = balance;
      if (roomId === 'room-10') {
        const arena = gameEngine.getRoom('lomi-arena');
        if (arena) arena.jackpotPoolBalance = balance;
        const def = gameEngine.getRoom('default');
        if (def) def.jackpotPoolBalance = balance;
      }
    }

    return res.json({
      success: true,
      message: `Progressive jackpot pool for ${roomId} updated successfully`,
      pool: updatedRow
    });
  } catch (error: any) {
    console.error('❌ [Admin Jackpots Adjust Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to adjust jackpot pool' });
  }
});

/**
 * Coins & Rewards Desk: View circulation, top coin holders & recent coin transactions
 */
router.get('/coins', requireAdmin, async (_req, res) => {
  try {
    const [statsRes, topUsersRes, recentTxRes] = await Promise.all([
      query(`
        SELECT 
          COALESCE(SUM(balance), 0) as total_circulation,
          COALESCE(SUM(lifetime_earned), 0) as total_earned,
          COALESCE(SUM(lifetime_redeemed), 0) as total_redeemed,
          COUNT(*) as total_holders
        FROM coin_wallets
      `),
      query(`
        SELECT cw.*, u.full_name as user_name, u.phone as user_phone
        FROM coin_wallets cw
        JOIN users u ON cw.user_id = u.id
        ORDER BY cw.balance DESC
        LIMIT 25
      `),
      query(`
        SELECT ct.*, u.full_name as user_name, u.phone as user_phone
        FROM coin_transactions ct
        JOIN users u ON ct.user_id = u.id
        ORDER BY ct.created_at DESC
        LIMIT 50
      `)
    ]);

    const s = statsRes.rows[0] || {};
    return res.json({
      success: true,
      stats: {
        totalCirculation: parseInt(s.total_circulation || '0', 10),
        totalEarned: parseInt(s.total_earned || '0', 10),
        totalRedeemed: parseInt(s.total_redeemed || '0', 10),
        totalHolders: parseInt(s.total_holders || '0', 10),
        earningRate: '1.5 coins per 1 ETB deposit',
        redemptionRate: '1,000 coins = 10 ETB bonus'
      },
      topHolders: topUsersRes.rows,
      recentTransactions: recentTxRes.rows
    });
  } catch (error: any) {
    console.error('❌ [Admin Coins GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve coin statistics' });
  }
});

/**
 * Coins & Rewards Desk: Admin Manual Coin Credit/Debit
 */
router.post('/coins/adjust', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { userId, amount, reason } = req.body;
    if (!userId || typeof amount !== 'number' || amount === 0) {
      return res.status(400).json({ success: false, error: 'Valid userId and non-zero amount are required' });
    }

    const desc = reason || `Admin manual adjustment of ${amount > 0 ? '+' : ''}${amount} coins`;
    const result = await coinService.adminAdjustCoins(userId, amount, desc);

    return res.json({
      success: true,
      message: `Coins adjusted successfully for user ${userId}`,
      newBalance: result.newBalance
    });
  } catch (error: any) {
    console.error('❌ [Admin Coins Adjust Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to adjust coins' });
  }
});

/**
 * Agents Desk: List All Registered Agents
 */
router.get('/agents', requireAdmin, async (_req, res) => {
  try {
    const [agentsRes, summaryRes] = await Promise.all([
      query(`
        SELECT 
          ap.*,
          u.full_name,
          u.phone,
          u.created_at as user_created_at,
          COALESCE((SELECT COUNT(*) FROM users WHERE agent_id = ap.id), 0) as total_players,
          COALESCE((SELECT COUNT(*) FROM users WHERE agent_id = ap.id AND has_deposited = true), 0) as active_players,
          COALESCE((SELECT SUM(amount) FROM agent_player_deposits WHERE agent_id = ap.id), 0) as total_volume_deposited
        FROM agent_profiles ap
        JOIN users u ON ap.user_id = u.id
        ORDER BY ap.created_at DESC
      `),
      query(`
        SELECT 
          COUNT(*) as total_agents,
          COUNT(*) FILTER (WHERE status = 'active') as active_agents,
          COUNT(*) FILTER (WHERE status = 'pending') as pending_agents,
          COUNT(*) FILTER (WHERE status = 'suspended') as suspended_agents,
          COALESCE(SUM(wallet_balance), 0) as total_float,
          COUNT(*) FILTER (WHERE wallet_balance < low_balance_threshold AND status = 'active') as low_balance_alerts
        FROM agent_profiles
      `)
    ]);

    const s = summaryRes.rows[0] || {};

    return res.json({
      success: true,
      summary: {
        totalAgents: parseInt(s.total_agents || '0', 10),
        activeAgents: parseInt(s.active_agents || '0', 10),
        pendingAgents: parseInt(s.pending_agents || '0', 10),
        suspendedAgents: parseInt(s.suspended_agents || '0', 10),
        totalFloat: parseFloat(s.total_float || '0'),
        lowBalanceAlerts: parseInt(s.low_balance_alerts || '0', 10)
      },
      agents: agentsRes.rows.map(row => ({
        ...row,
        city: row.city || 'Addis Ababa',
        target_players: parseInt(row.target_players || '50', 10),
        portal_access: row.portal_access ?? true,
        wallet_balance: parseFloat(row.wallet_balance || '0'),
        initial_deposit: parseFloat(row.initial_deposit || '10000'),
        low_balance_threshold: parseFloat(row.low_balance_threshold || '5000'),
        target_monthly: parseFloat(row.target_monthly || '50000'),
        commission_rate: parseFloat(row.commission_rate || '3.00'),
        cashout_commission_rate: parseFloat(row.cashout_commission_rate || '2.00'),
        total_players: parseInt(row.total_players || '0', 10),
        active_players: parseInt(row.active_players || '0', 10),
        total_volume_deposited: parseFloat(row.total_volume_deposited || '0'),
        refLink: `https://t.me/${(process.env.TELEGRAM_BOT_USERNAME || 'sonicbingobot').replace(/^@/, '')}?start=agent_${row.agent_code}`
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin GET Agents Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve agents list' });
  }
});

/**
 * Agents Desk: Get Detailed Agent Profile, Recruited Players & Cash Flow
 */
router.get('/agents/:id/details', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const agentRes = await query(`
      SELECT ap.*, u.full_name, u.phone, u.created_at as user_created_at
      FROM agent_profiles ap
      JOIN users u ON ap.user_id = u.id
      WHERE ap.id = $1
    `, [id]);

    if (agentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Agent profile not found' });
    }
    const agent = agentRes.rows[0];

    const [playersRes, depositsRes, payoutsRes, recentTxRes] = await Promise.all([
      query(`
        SELECT u.id, u.full_name, u.phone, u.created_at, u.has_deposited,
               COALESCE(w.balance, 0) as wallet_balance,
               COALESCE((SELECT SUM(amount) FROM deposit_requests WHERE user_id = u.id AND status = 'approved'), 0) as total_deposited
        FROM users u
        LEFT JOIN wallets w ON u.id = w.user_id
        WHERE u.agent_id = $1
        ORDER BY u.created_at DESC
        LIMIT 50
      `, [id]),
      query(`
        SELECT COALESCE(SUM(amount), 0) as total_deposits, COUNT(*) as total_deposit_count
        FROM agent_player_deposits
        WHERE agent_id = $1
      `, [id]),
      query(`
        SELECT COALESCE(SUM(amount), 0) as total_payouts, COUNT(*) as total_payout_count
        FROM agent_commission_payout_requests
        WHERE agent_id = $1 AND status = 'approved'
      `, [id]),
      query(`
        SELECT 
          apd.id, 
          COALESCE(u.full_name, 'Player') as player_name, 
          COALESCE(u.phone, '—') as player_phone, 
          apd.amount, 
          apd.payment_method as deposit_method, 
          'completed' as status, 
          apd.created_at
        FROM agent_player_deposits apd
        LEFT JOIN users u ON apd.player_user_id = u.id
        WHERE apd.agent_id = $1
        ORDER BY apd.created_at DESC
        LIMIT 10
      `, [id])
    ]);

    return res.json({
      success: true,
      agent: {
        ...agent,
        city: agent.city || 'Addis Ababa',
        target_players: parseInt(agent.target_players || '50', 10),
        portal_access: agent.portal_access ?? true,
        wallet_balance: parseFloat(agent.wallet_balance || '0'),
        commission_rate: parseFloat(agent.commission_rate || '3.00'),
        cashout_commission_rate: parseFloat(agent.cashout_commission_rate || '2.00'),
        target_monthly: parseFloat(agent.target_monthly || '50000.00'),
        low_balance_threshold: parseFloat(agent.low_balance_threshold || '5000.00'),
        refLink: `https://t.me/${(process.env.TELEGRAM_BOT_USERNAME || 'sonicbingobot').replace(/^@/, '')}?start=agent_${agent.agent_code}`
      },
      stats: {
        totalDeposits: parseFloat(depositsRes.rows[0]?.total_deposits || '0'),
        depositCount: parseInt(depositsRes.rows[0]?.total_deposit_count || '0', 10),
        totalPayouts: parseFloat(payoutsRes.rows[0]?.total_payouts || '0'),
        payoutCount: parseInt(payoutsRes.rows[0]?.total_payout_count || '0', 10),
        totalPlayers: playersRes.rows.length
      },
      players: playersRes.rows.map(p => ({
        id: p.id,
        fullName: p.full_name || 'Player',
        phone: p.phone,
        balance: parseFloat(p.wallet_balance || '0'),
        totalDeposited: parseFloat(p.total_deposited || '0'),
        hasDeposited: p.has_deposited || false,
        createdAt: p.created_at
      })),
      recentTransactions: recentTxRes.rows
    });
  } catch (error: any) {
    console.error('❌ [Admin Agent Details Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve agent details' });
  }
});

/**
 * Agents Desk: Create / Register New Agent
 */
router.post('/agents/create', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const {
      fullName,
      phone,
      city,
      initialDeposit,
      targetMonthly,
      targetPlayers,
      commissionRate,
      cashoutCommissionRate,
      customCode,
      password
    } = req.body;

    if (!fullName || !phone) {
      return res.status(400).json({ success: false, error: 'Full name and phone number are required' });
    }

    const cleanPhone = phone.trim();
    const cleanName = fullName.trim();
    const cleanCity = (city || 'Addis Ababa').trim();
    const initDeposit = typeof initialDeposit === 'number' && initialDeposit >= 0 ? initialDeposit : 10000.00;
    const target = typeof targetMonthly === 'number' && targetMonthly > 0 ? targetMonthly : 50000.00;
    const playersTarget = typeof targetPlayers === 'number' && targetPlayers > 0 ? targetPlayers : 50;
    const depCommission = typeof commissionRate === 'number' && commissionRate >= 0 ? commissionRate : 5.00;
    const withCommission = typeof cashoutCommissionRate === 'number' && cashoutCommissionRate >= 0 ? cashoutCommissionRate : 0.00;

    // Use admin-supplied password or generate secure default
    const rawPassword = (typeof password === 'string' && password.trim().length >= 4)
      ? password.trim()
      : `Sonic@${Math.floor(1000 + Math.random() * 9000)}`;
    const hashedPassword = await bcrypt.hash(rawPassword, 10);

    const agentCode = customCode
      ? customCode.trim().toUpperCase()
      : `AGT-${Math.floor(1000 + Math.random() * 9000)}`;

    const result = await withTransaction(async (client) => {
      let userId: string;
      const userCheck = await client.query('SELECT id FROM users WHERE phone = $1', [cleanPhone]);

      if (userCheck.rows.length > 0) {
        userId = userCheck.rows[0].id;
        await client.query(
          "UPDATE users SET role = 'agent', full_name = $1, password_hash = $2, pin_hash = $2, updated_at = NOW() WHERE id = $3",
          [cleanName, hashedPassword, userId]
        );
      } else {
        const newUserRes = await client.query(
          "INSERT INTO users (phone, full_name, role, password_hash, pin_hash) VALUES ($1, $2, 'agent', $3, $3) RETURNING id",
          [cleanPhone, cleanName, hashedPassword]
        );
        userId = newUserRes.rows[0].id;
        await client.query("INSERT INTO wallets (user_id, balance, bonus) VALUES ($1, 0.00, 50.00)", [userId]);
      }

      const profileCheck = await client.query('SELECT id FROM agent_profiles WHERE user_id = $1', [userId]);
      if (profileCheck.rows.length > 0) {
        throw new Error('This user is already registered as an agent.');
      }

      const baseDeposit = parseFloat(initDeposit) || 0;
      const commRate = parseFloat(depCommission) || 5.0;
      const upfrontComm = Math.round(baseDeposit * (commRate / 100) * 100) / 100;
      const totalInitialFloat = baseDeposit + upfrontComm;

      const apRes = await client.query(
        `INSERT INTO agent_profiles (
          user_id, agent_code, status, wallet_balance, initial_deposit,
          low_balance_threshold, target_monthly, target_players,
          commission_rate, cashout_commission_rate, city, portal_access
        )
        VALUES ($1, $2, 'active', $3, $4, 5000.00, $5, $6, $7, $8, $9, true)
        RETURNING *`,
        [userId, agentCode, totalInitialFloat, baseDeposit, target, playersTarget, depCommission, 0.00, cleanCity]
      );

      if (upfrontComm > 0) {
        await client.query(
          `INSERT INTO agent_commissions 
            (agent_id, source_type, source_id, amount, commission_rate, commission_earned)
           VALUES ($1, 'topup_commission', $2, $3, $4, $5)`,
          [apRes.rows[0].id, apRes.rows[0].id, baseDeposit, commRate, upfrontComm]
        );
      }

      return {
        userId,
        profile: apRes.rows[0]
      };
    });

    return res.json({
      success: true,
      message: `Agent registered successfully with code ${result.profile.agent_code}`,
      agent: {
        ...result.profile,
        fullName: cleanName,
        phone: cleanPhone,
        city: cleanCity,
        initialPassword: rawPassword,
        refLink: `https://t.me/${(process.env.TELEGRAM_BOT_USERNAME || 'sonicbingobot').replace(/^@/, '')}?start=agent_${result.profile.agent_code}`
      }
    });
  } catch (error: any) {
    if (error.code === '23505') {
      return res.status(409).json({ success: false, error: 'Agent code or phone already exists.' });
    }
    console.error('❌ [Admin Create Agent Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to create agent' });
  }
});

/**
 * Agents Desk: Full Control Edit Agent
 */
router.put('/agents/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const {
      fullName,
      phone,
      city,
      commissionRate,
      cashoutCommissionRate,
      targetMonthly,
      targetPlayers,
      lowBalanceThreshold,
      walletBalance,
      password,
      status,
      portalAccess
    } = req.body;

    const agentRes = await query('SELECT * FROM agent_profiles WHERE id = $1', [id]);
    if (agentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Agent profile not found' });
    }
    const agent = agentRes.rows[0];
    const userId = agent.user_id;

    await withTransaction(async (client) => {
      // 1. Update user fields
      const userUpdates: string[] = [];
      const userValues: any[] = [];
      let uIdx = 1;

      if (typeof fullName === 'string' && fullName.trim()) {
        userUpdates.push(`full_name = $${uIdx++}`);
        userValues.push(fullName.trim());
      }
      if (typeof phone === 'string' && phone.trim()) {
        userUpdates.push(`phone = $${uIdx++}`);
        userValues.push(phone.trim());
      }
      if (typeof password === 'string' && password.trim().length >= 4) {
        const hash = await bcrypt.hash(password.trim(), 10);
        userUpdates.push(`password_hash = $${uIdx++}`);
        userValues.push(hash);
        userUpdates.push(`pin_hash = $${uIdx++}`);
        userValues.push(hash);
      }

      if (userUpdates.length > 0) {
        userUpdates.push('updated_at = NOW()');
        userValues.push(userId);
        await client.query(
          `UPDATE users SET ${userUpdates.join(', ')} WHERE id = $${uIdx}`,
          userValues
        );
      }

      // 2. Update agent profile fields
      const profUpdates: string[] = [];
      const profValues: any[] = [];
      let pIdx = 1;

      if (typeof commissionRate === 'number' && commissionRate >= 0) {
        profUpdates.push(`commission_rate = $${pIdx++}`);
        profValues.push(commissionRate);
      }
      if (typeof cashoutCommissionRate === 'number' && cashoutCommissionRate >= 0) {
        profUpdates.push(`cashout_commission_rate = $${pIdx++}`);
        profValues.push(cashoutCommissionRate);
      }
      if (typeof city === 'string' && city.trim()) {
        profUpdates.push(`city = $${pIdx++}`);
        profValues.push(city.trim());
      }
      if (typeof targetMonthly === 'number' && targetMonthly >= 0) {
        profUpdates.push(`target_monthly = $${pIdx++}`);
        profValues.push(targetMonthly);
      }
      if (typeof targetPlayers === 'number' && targetPlayers >= 0) {
        profUpdates.push(`target_players = $${pIdx++}`);
        profValues.push(targetPlayers);
      }
      if (typeof lowBalanceThreshold === 'number' && lowBalanceThreshold >= 0) {
        profUpdates.push(`low_balance_threshold = $${pIdx++}`);
        profValues.push(lowBalanceThreshold);
      }
      if (typeof walletBalance === 'number' && walletBalance >= 0) {
        profUpdates.push(`wallet_balance = $${pIdx++}`);
        profValues.push(walletBalance);
      }
      if (typeof status === 'string' && ['active', 'suspended', 'pending'].includes(status)) {
        profUpdates.push(`status = $${pIdx++}`);
        profValues.push(status);
      }
      if (typeof portalAccess === 'boolean') {
        profUpdates.push(`portal_access = $${pIdx++}`);
        profValues.push(portalAccess);
      }

      if (profUpdates.length > 0) {
        profUpdates.push('updated_at = NOW()');
        profValues.push(id);
        await client.query(
          `UPDATE agent_profiles SET ${profUpdates.join(', ')} WHERE id = $${pIdx}`,
          profValues
        );
      }
    });

    const updatedRes = await query(
      `SELECT ap.*, u.full_name, u.phone 
       FROM agent_profiles ap 
       JOIN users u ON ap.user_id = u.id 
       WHERE ap.id = $1`,
      [id]
    );

    return res.json({
      success: true,
      message: 'Agent information updated successfully',
      agent: updatedRes.rows[0]
    });
  } catch (error: any) {
    console.error('❌ [Admin Update Agent Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to update agent' });
  }
});

/**
 * Agents Desk: Toggle Portal Access
 */
router.post('/agents/:id/portal-toggle', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { portalAccess } = req.body;
    const updateRes = await query(
      'UPDATE agent_profiles SET portal_access = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [Boolean(portalAccess), id]
    );
    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Agent not found' });
    }
    return res.json({ success: true, agent: updateRes.rows[0] });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Agents Desk: Delete Agent (Safe Revocation)
 */
router.delete('/agents/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;

    const agentRes = await query('SELECT * FROM agent_profiles WHERE id = $1', [id]);
    if (agentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Agent profile not found' });
    }
    const agent = agentRes.rows[0];
    const userId = agent.user_id;

    await withTransaction(async (client) => {
      await client.query("DELETE FROM agent_recharge_requests WHERE agent_id = $1 AND status = 'pending'", [id]);
      await client.query('DELETE FROM agent_profiles WHERE id = $1', [id]);
      await client.query("UPDATE users SET role = 'player', updated_at = NOW() WHERE id = $1", [userId]);
    });

    return res.json({
      success: true,
      message: `Agent ${agent.agent_code} deleted successfully. Account downgraded to player.`
    });
  } catch (error: any) {
    console.error('❌ [Admin Delete Agent Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to delete agent' });
  }
});

/**
 * Agents Desk: Update Agent Status (active / suspended)
 */
router.post('/agents/:id/status', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['active', 'suspended', 'pending'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid status value' });
    }

    const updateRes = await query(
      'UPDATE agent_profiles SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [status, id]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Agent not found' });
    }

    return res.json({
      success: true,
      message: `Agent status updated to ${status}`,
      agent: updateRes.rows[0]
    });
  } catch (error: any) {
    console.error('❌ [Admin Agent Status Error]:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Agents Desk: Direct Admin Float Adjustment (Add or Deduct Agent Wallet Balance)
 */
router.post('/agents/:id/adjust-float', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const rawType = String(req.body?.type || '').toLowerCase();
    const adjType = rawType === 'add' || rawType === 'deduct' ? rawType : null;
    const adjAmount = Number(Number(req.body?.amount || 0).toFixed(2));
    const reason = String(req.body?.reason || '').trim();

    if (!adjType) {
      return res.status(400).json({ success: false, error: 'Adjustment type must be "add" or "deduct"' });
    }
    if (!Number.isFinite(adjAmount) || adjAmount <= 0 || adjAmount > 10000000) {
      return res.status(400).json({ success: false, error: 'Amount must be greater than 0 and at most 10,000,000 ETB' });
    }
    if (!reason) {
      return res.status(400).json({ success: false, error: 'Adjustment reason is required' });
    }

    const result = await withTransaction(async (client) => {
      const agRes = await client.query<{
        id: string;
        user_id: string;
        agent_code: string;
        wallet_balance: string;
        low_balance_threshold: string | null;
        low_balance_alert_sent: boolean | null;
      }>(
        `SELECT id, user_id, agent_code, wallet_balance, low_balance_threshold, low_balance_alert_sent
         FROM agent_profiles
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );

      if (agRes.rows.length === 0) {
        const err: any = new Error('Agent not found');
        err.statusCode = 404;
        throw err;
      }

      const ag = agRes.rows[0];
      const currentBal = parseFloat(ag.wallet_balance || '0');
      const lowThresh = parseFloat(ag.low_balance_threshold || '5000');

      if (adjType === 'deduct' && adjAmount > currentBal) {
        const err: any = new Error(`Insufficient float balance (Available: ${currentBal.toFixed(2)} ETB)`);
        err.statusCode = 400;
        throw err;
      }

      const newBal = Number((adjType === 'add' ? currentBal + adjAmount : currentBal - adjAmount).toFixed(2));
      const nextAlertSent = newBal > lowThresh ? false : Boolean(ag.low_balance_alert_sent);

      await client.query(
        `UPDATE agent_profiles
         SET wallet_balance = $1,
             low_balance_alert_sent = $2,
             updated_at = NOW()
         WHERE id = $3`,
        [newBal, nextAlertSent, ag.id]
      );

      const refCode = `ADJ-FLT-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const signedAmount = adjType === 'add' ? adjAmount : -adjAmount;
      const adminLabel = req.user?.fullName || 'Admin';

      await client.query(
        `INSERT INTO wallet_transactions (
          user_id, type, amount, balance_after, reference_code, status, payment_method, description
        ) VALUES ($1, 'admin_adjustment', $2, $3, $4, 'completed', 'Admin', $5)`,
        [
          ag.user_id,
          signedAmount,
          newBal,
          refCode,
          `[ADMIN FLOAT ${adjType === 'add' ? '+' : '-'}] ${adjAmount.toFixed(2)} ETB (${reason}) by ${adminLabel}`
        ]
      );

      return {
        agentId: ag.id,
        userId: ag.user_id,
        agentCode: ag.agent_code,
        previousBalance: currentBal,
        newBalance: newBal,
        signedAmount,
        refCode
      };
    });

    io.to(`user_${result.userId}`).emit('agent_wallet_updated', {
      agentId: result.agentId,
      walletBalance: result.newBalance,
      message: `Admin ${adjType === 'add' ? 'added' : 'deducted'} ${adjAmount.toFixed(2)} ETB float (${reason})`
    });
    io.emit(`agent_${result.agentId}_balance`, {
      type: 'admin_float_adjustment',
      amount: result.signedAmount,
      newBalance: result.newBalance,
      reason
    });

    return res.json({
      success: true,
      message: `Float ${adjType === 'add' ? 'credited' : 'deducted'}: ${adjAmount.toFixed(2)} ETB (New float: ${result.newBalance.toFixed(2)} ETB)`,
      ...result
    });
  } catch (error: any) {
    console.error('❌ [Admin Agent Adjust Float Error]:', error);
    return res.status(error?.statusCode || 500).json({ success: false, error: error?.message || 'Failed to adjust agent float' });
  }
});

/**
 * GET /api/admin/agents/funds
 * Read-only ledger of all Agent -> Player bonus fund transfers (EAT UTC+3).
 * Uses INNER JOIN agent_profiles to strictly exclude player-to-player transfers.
 */
router.get('/agents/funds', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const rawPeriod = typeof req.query.period === 'string' ? req.query.period.trim().toLowerCase() : 'today';
    const ALLOWED_PERIODS = ['today', 'yesterday', 'week', '7d', 'month', '30d', 'all', 'custom'];
    const period = ALLOWED_PERIODS.includes(rawPeriod) ? rawPeriod : 'today';

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const from = typeof req.query.from === 'string' && datePattern.test(req.query.from.trim()) ? req.query.from.trim() : undefined;
    const to = typeof req.query.to === 'string' && datePattern.test(req.query.to.trim()) ? req.query.to.trim() : undefined;
    const agentId = typeof req.query.agentId === 'string' ? req.query.agentId.trim() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;

    await query(`
      CREATE TABLE IF NOT EXISTS fund_transfers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        sender_id UUID NOT NULL REFERENCES users(id),
        recipient_id UUID NOT NULL REFERENCES users(id),
        recipient_username VARCHAR(100),
        amount NUMERIC(12, 2) NOT NULL,
        credited_wallet VARCHAR(32) NOT NULL DEFAULT 'bonus_balance',
        status VARCHAR(20) NOT NULL DEFAULT 'completed',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);

    const bounds = resolveEatPeriodBounds(period, from, to);
    const todayBounds = resolveEatPeriodBounds('today');
    const weekBounds = resolveEatPeriodBounds('week');
    const monthBounds = resolveEatPeriodBounds('month');

    const params: any[] = [bounds.startIso, bounds.endIso];
    let whereSql = `ft.created_at >= $1 AND ft.created_at <= $2`;

    if (agentId && agentId !== 'all') {
      params.push(agentId);
      const aIdx = params.length;
      whereSql += ` AND (ap.id::text = $${aIdx} OR ft.sender_id::text = $${aIdx})`;
    }

    if (search.length > 0) {
      const recCond = buildPlayerSearchCondition(search, params, 'rec_u', false);
      const agentCond = buildPlayerSearchCondition(search, params, 'agent_u', false);
      params.push(`%${search.replace(/^@+/, '')}%`);
      const codeIdx = params.length;
      whereSql += ` AND (${recCond} OR ${agentCond} OR ap.agent_code ILIKE $${codeIdx})`;
    }

    const [rowsRes, countRes, sumRes, quickRes, agentsRes] = await Promise.all([
      query(
        `SELECT
           ft.id,
           ft.amount,
           ft.credited_wallet,
           ft.status,
           ft.created_at,
           ap.id AS agent_profile_id,
           ap.agent_code,
           COALESCE(agent_u.full_name, 'Agent') AS agent_name,
           agent_u.phone AS agent_phone,
           ft.recipient_id,
           COALESCE(rec_u.full_name, 'Player') AS recipient_name,
           COALESCE(NULLIF(ft.recipient_username, ''), rec_u.telegram_username) AS recipient_username,
           rec_u.phone AS recipient_phone
         FROM fund_transfers ft
         INNER JOIN agent_profiles ap ON ap.user_id = ft.sender_id
         LEFT JOIN users agent_u ON agent_u.id = ft.sender_id
         LEFT JOIN users rec_u ON rec_u.id = ft.recipient_id
         WHERE ${whereSql}
         ORDER BY ft.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      query(
        `SELECT COUNT(*)::int AS total
         FROM fund_transfers ft
         INNER JOIN agent_profiles ap ON ap.user_id = ft.sender_id
         LEFT JOIN users agent_u ON agent_u.id = ft.sender_id
         LEFT JOIN users rec_u ON rec_u.id = ft.recipient_id
         WHERE ${whereSql}`,
        params
      ),
      query(
        `SELECT
           COALESCE(SUM(ft.amount), 0) AS total_amount,
           COUNT(*)::int AS transfer_count,
           COUNT(DISTINCT ft.sender_id)::int AS active_agents_count,
           COUNT(DISTINCT ft.recipient_id)::int AS unique_recipients_count
         FROM fund_transfers ft
         INNER JOIN agent_profiles ap ON ap.user_id = ft.sender_id
         LEFT JOIN users agent_u ON agent_u.id = ft.sender_id
         LEFT JOIN users rec_u ON rec_u.id = ft.recipient_id
         WHERE ${whereSql}`,
        params
      ),
      query(
        `SELECT
           COALESCE(SUM(CASE WHEN ft.created_at >= $1 AND ft.created_at <= $2 THEN ft.amount ELSE 0 END), 0) AS today_total,
           COALESCE(SUM(CASE WHEN ft.created_at >= $3 AND ft.created_at <= $4 THEN ft.amount ELSE 0 END), 0) AS week_total,
           COALESCE(SUM(CASE WHEN ft.created_at >= $5 AND ft.created_at <= $6 THEN ft.amount ELSE 0 END), 0) AS month_total
         FROM fund_transfers ft
         INNER JOIN agent_profiles ap ON ap.user_id = ft.sender_id`,
        [
          todayBounds.startIso, todayBounds.endIso,
          weekBounds.startIso, weekBounds.endIso,
          monthBounds.startIso, monthBounds.endIso
        ]
      ),
      query(
        `SELECT ap.id, ap.user_id, ap.agent_code, COALESCE(u.full_name, 'Agent') AS full_name
         FROM agent_profiles ap
         LEFT JOIN users u ON u.id = ap.user_id
         ORDER BY COALESCE(u.full_name, ap.agent_code) ASC`
      )
    ]);

    const total = countRes.rows[0]?.total || 0;
    const sumRow = sumRes.rows[0] || {};
    const quickRow = quickRes.rows[0] || {};

    return res.json({
      success: true,
      period,
      periodLabel: bounds.label,
      summary: {
        totalAmount: parseFloat(sumRow.total_amount || '0'),
        transferCount: sumRow.transfer_count || 0,
        activeAgentsCount: sumRow.active_agents_count || 0,
        uniqueRecipientsCount: sumRow.unique_recipients_count || 0,
        todayTotal: parseFloat(quickRow.today_total || '0'),
        weekTotal: parseFloat(quickRow.week_total || '0'),
        monthTotal: parseFloat(quickRow.month_total || '0')
      },
      agents: agentsRes.rows.map((a: any) => ({
        id: a.id,
        userId: a.user_id,
        agentCode: a.agent_code || 'AG',
        fullName: a.full_name || 'Agent'
      })),
      transfers: rowsRes.rows.map((r: any) => ({
        id: r.id,
        amount: parseFloat(r.amount || '0'),
        creditedWallet: r.credited_wallet || 'bonus_balance',
        status: r.status || 'completed',
        createdAt: r.created_at,
        agentProfileId: r.agent_profile_id,
        agentCode: r.agent_code || 'AG',
        agentName: r.agent_name || 'Agent',
        agentPhone: r.agent_phone || '',
        recipientId: r.recipient_id,
        recipientName: r.recipient_name || 'Player',
        recipientUsername: r.recipient_username || null,
        recipientPhone: r.recipient_phone || ''
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error: any) {
    console.error('❌ [Admin Agents Funds Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to load agents fund transfers' });
  }
});

router.get('/agents/recharges', requireAdmin, async (req, res) => {
  try {
    const status = req.query.status as string;
    const whereClause = status ? 'WHERE arr.status = $1' : '';
    const params = status ? [status] : [];

    const rechargesRes = await query(
      `SELECT arr.*, ap.agent_code, u.full_name as agent_name, u.phone as agent_phone, ap.wallet_balance as current_agent_balance
       FROM agent_recharge_requests arr
       JOIN agent_profiles ap ON arr.agent_id = ap.id
       JOIN users u ON ap.user_id = u.id
       ${whereClause}
       ORDER BY arr.created_at DESC
       LIMIT 100`,
      params
    );

    return res.json({
      success: true,
      recharges: rechargesRes.rows
    });
  } catch (error: any) {
    console.error('❌ [Admin Agent Recharges GET Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve agent recharge requests' });
  }
});

/**
 * Agents Desk: Approve Agent Recharge Request
 */
router.post('/agents/recharges/:id/approve', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const adminId = req.user!.id;

    const result = await withTransaction(async (client) => {
      const reqRes = await client.query(
        'SELECT * FROM agent_recharge_requests WHERE id = $1 FOR UPDATE',
        [id]
      );

      if (reqRes.rows.length === 0) {
        throw new Error('Recharge request not found');
      }

      const recharge = reqRes.rows[0];
      if (recharge.status !== 'pending') {
        throw new Error(`Request is already ${recharge.status}`);
      }

      const amount = parseFloat(recharge.amount);

      // Fetch agent commission rate (e.g. 5%)
      const apRes = await client.query(
        'SELECT commission_rate FROM agent_profiles WHERE id = $1',
        [recharge.agent_id]
      );
      const commissionRate = parseFloat(apRes.rows[0]?.commission_rate || '5.0');
      const commissionEarned = Math.round(amount * (commissionRate / 100) * 100) / 100;
      const totalFloatCredit = amount + commissionEarned;

      // 1. Mark recharge approved
      await client.query(
        `UPDATE agent_recharge_requests 
         SET status = 'approved', reviewed_by = $1, reviewed_at = NOW() 
         WHERE id = $2`,
        [adminId, id]
      );

      // 2. Credit agent wallet with Upfront Commission + Amount
      const agentRes = await client.query(
        `UPDATE agent_profiles 
         SET wallet_balance = wallet_balance + $1, 
             low_balance_alert_sent = FALSE,
             updated_at = NOW() 
         WHERE id = $2 
         RETURNING wallet_balance, agent_code`,
        [totalFloatCredit, recharge.agent_id]
      );

      // 3. Record in agent_commissions audit table
      await client.query(
        `INSERT INTO agent_commissions 
          (agent_id, source_type, source_id, amount, commission_rate, commission_earned)
         VALUES ($1, 'topup_commission', $2, $3, $4, $5)`,
        [recharge.agent_id, id, amount, commissionRate, commissionEarned]
      );

      return {
        agentId: recharge.agent_id,
        amount,
        commissionEarned,
        totalFloatCredit,
        newBalance: parseFloat(agentRes.rows[0]?.wallet_balance || '0'),
        agentCode: agentRes.rows[0]?.agent_code
      };
    });

    // Notify agent via WebSocket
    io.emit(`agent_${result.agentId}_balance`, {
      type: 'recharge_approved',
      amount: result.totalFloatCredit,
      baseAmount: result.amount,
      commissionEarned: result.commissionEarned,
      newBalance: result.newBalance
    });

    return res.json({
      success: true,
      message: `Recharge of ${result.amount.toFixed(2)} ETB approved for agent ${result.agentCode}`,
      newAgentBalance: result.newBalance
    });
  } catch (error: any) {
    console.error('❌ [Admin Approve Recharge Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to approve recharge request' });
  }
});

/**
 * Agents Desk: Reject Agent Recharge Request
 */
router.post('/agents/recharges/:id/reject', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const adminId = req.user!.id;
    const { adminNotes } = req.body;

    const result = await query(
      `UPDATE agent_recharge_requests 
       SET status = 'rejected', reviewed_by = $1, reviewed_at = NOW(), admin_notes = $2 
       WHERE id = $3 AND status = 'pending' 
       RETURNING *`,
      [adminId, adminNotes || 'Rejected by admin', id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Pending recharge request not found' });
    }

    return res.json({
      success: true,
      message: 'Recharge request rejected',
      recharge: result.rows[0]
    });
  } catch (error: any) {
    console.error('❌ [Admin Reject Recharge Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to reject recharge request' });
  }
});

/**
 * Agent Commission Payout Requests (Admin Control Desk)
 * GET /api/admin/agents/payouts
 */
router.get('/agents/payouts', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const status = (req.query.status as string || 'all').toLowerCase();
    let sql = `
      SELECT acpr.id, acpr.agent_id, acpr.amount, acpr.payout_method, acpr.payout_account,
             acpr.status, acpr.admin_notes, acpr.created_at, acpr.settled_at,
             ap.agent_code, ap.commission_balance, ap.wallet_balance,
             u.full_name as agent_name, u.phone as agent_phone, u.telegram_username as agent_username
      FROM agent_commission_payout_requests acpr
      JOIN agent_profiles ap ON acpr.agent_id = ap.id
      JOIN users u ON ap.user_id = u.id
    `;
    const params: any[] = [];
    if (status !== 'all') {
      params.push(status);
      sql += ` WHERE acpr.status = $${params.length}`;
    }
    sql += ` ORDER BY acpr.created_at DESC LIMIT 100`;

    const [payoutsRes, countsRes] = await Promise.all([
      query(sql, params),
      query(`
        SELECT 
          COUNT(*) as total_count,
          COUNT(*) FILTER (WHERE status = 'pending') as pending_count,
          COUNT(*) FILTER (WHERE status = 'approved') as approved_count,
          COUNT(*) FILTER (WHERE status = 'rejected') as rejected_count,
          COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0) as total_approved_amount,
          COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0) as total_pending_amount
        FROM agent_commission_payout_requests
      `)
    ]);

    const c = countsRes.rows[0] || {};
    return res.json({
      success: true,
      pendingCount: parseInt(c.pending_count || '0', 10),
      summary: {
        totalCount: parseInt(c.total_count || '0', 10),
        pendingCount: parseInt(c.pending_count || '0', 10),
        approvedCount: parseInt(c.approved_count || '0', 10),
        rejectedCount: parseInt(c.rejected_count || '0', 10),
        totalApprovedAmount: parseFloat(c.total_approved_amount || '0'),
        totalPendingAmount: parseFloat(c.total_pending_amount || '0')
      },
      payouts: payoutsRes.rows.map(p => ({
        id: p.id,
        agentId: p.agent_id,
        agentCode: p.agent_code,
        agentName: p.agent_name || 'Agent',
        agentPhone: p.agent_phone || '',
        agentUsername: p.agent_username || '',
        amount: parseFloat(p.amount),
        payoutMethod: p.payout_method,
        payoutAccount: p.payout_account,
        status: p.status,
        adminNotes: p.admin_notes || null,
        createdAt: p.created_at,
        settledAt: p.settled_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin GET Agent Payouts Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to retrieve agent payout requests' });
  }
});

/**
 * Approve Agent Commission Payout
 * POST /api/admin/agents/payouts/:id/approve
 */
router.post('/agents/payouts/:id/approve', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { txRef, notes } = req.body;
    const adminRef = (txRef || '').trim() || (notes || '').trim() || 'ADMIN-DISBURSED';

    const result = await withTransaction(async (client) => {
      const pRes = await client.query(
        `SELECT acpr.*, ap.agent_code, ap.user_id, u.full_name as agent_name 
         FROM agent_commission_payout_requests acpr
         JOIN agent_profiles ap ON acpr.agent_id = ap.id
         JOIN users u ON ap.user_id = u.id
         WHERE acpr.id = $1 FOR UPDATE`,
        [id]
      );

      if (pRes.rows.length === 0) {
        throw new Error('Payout request not found');
      }

      const payout = pRes.rows[0];
      if (payout.status !== 'pending') {
        throw new Error(`Payout request is already ${payout.status}`);
      }

      // Mark request as approved with admin transaction reference
      await client.query(
        `UPDATE agent_commission_payout_requests
         SET status = 'approved',
             settled_at = NOW(),
             admin_notes = $1
         WHERE id = $2`,
        [adminRef, id]
      );

      return {
        id: payout.id,
        agentId: payout.agent_id,
        agentCode: payout.agent_code,
        agentName: payout.agent_name,
        amount: parseFloat(payout.amount),
        payoutMethod: payout.payout_method,
        payoutAccount: payout.payout_account,
        adminRef
      };
    });

    // Notify agent via WebSocket
    io.emit(`agent_${result.agentId}_payout_approved`, {
      id: result.id,
      amount: result.amount,
      payoutMethod: result.payoutMethod,
      adminRef: result.adminRef,
      status: 'approved'
    });
    io.emit('agent_payout_status_updated', { id: result.id, status: 'approved' });

    return res.json({
      success: true,
      message: `Commission payout of ${result.amount.toFixed(2)} ETB approved for Agent #${result.agentCode}. Ref: ${result.adminRef}`,
      payout: result
    });
  } catch (error: any) {
    console.error('❌ [Admin Approve Agent Payout Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to approve payout request' });
  }
});

/**
 * Reject Agent Commission Payout & Refund Commission Balance
 * POST /api/admin/agents/payouts/:id/reject
 */
router.post('/agents/payouts/:id/reject', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const rejectionReason = (reason || '').trim() || 'Disbursement rejected by compliance';

    const result = await withTransaction(async (client) => {
      const pRes = await client.query(
        `SELECT acpr.*, ap.agent_code, ap.commission_balance, u.full_name as agent_name 
         FROM agent_commission_payout_requests acpr
         JOIN agent_profiles ap ON acpr.agent_id = ap.id
         JOIN users u ON ap.user_id = u.id
         WHERE acpr.id = $1 FOR UPDATE`,
        [id]
      );

      if (pRes.rows.length === 0) {
        throw new Error('Payout request not found');
      }

      const payout = pRes.rows[0];
      const currentStatus = (payout.status || '').toLowerCase();
      if (currentStatus === 'paid' || currentStatus === 'approved' || currentStatus === 'rejected') {
        throw new Error(`Payout request is already ${payout.status}`);
      }

      const refundAmount = parseFloat(payout.amount);
      const now = new Date();
      const currentTimeline = Array.isArray(payout.timeline) ? payout.timeline : [];
      const newTimeline = [
        [now.toISOString(), `Rejected: ${rejectionReason}. ${refundAmount} ETB refunded to commission balance.`],
        ...currentTimeline
      ];

      // 1. Mark request rejected
      await client.query(
        `UPDATE agent_commission_payout_requests
         SET status = 'Rejected',
             rejection_reason = $1,
             admin_notes = COALESCE($2, admin_notes),
             settled_at = NOW(),
             timeline = $3::jsonb
         WHERE id = $4`,
        [rejectionReason, rejectionReason, JSON.stringify(newTimeline), id]
      );

      // 2. Refund deducted commission balance back to agent profile
      const agentUpdateRes = await client.query(
        `UPDATE agent_profiles
         SET commission_balance = COALESCE(commission_balance, 0) + $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING commission_balance`,
        [refundAmount, payout.agent_id]
      );

      const newCommissionBalance = parseFloat(agentUpdateRes.rows[0]?.commission_balance || '0');

      return {
        id: payout.id,
        agentId: payout.agent_id,
        agentCode: payout.agent_code,
        agentName: payout.agent_name,
        amount: refundAmount,
        newCommissionBalance,
        reason: rejectionReason
      };
    });

    // Notify agent via WebSocket
    io.emit(`agent_${result.agentId}_payout_rejected`, {
      id: result.id,
      amount: result.amount,
      reason: result.reason,
      newCommissionBalance: result.newCommissionBalance,
      status: 'rejected'
    });
    io.emit('agent_payout_status_updated', { id: result.id, status: 'rejected' });
    io.emit('admin_agent_payout_update', { id: result.id, status: 'Rejected' });

    return res.json({
      success: true,
      message: `Commission payout of ${result.amount.toFixed(2)} ETB rejected for Agent #${result.agentCode}. ${result.amount.toFixed(2)} ETB refunded back to commission balance!`,
      payout: result
    });
  } catch (error: any) {
    console.error('❌ [Admin Reject Agent Payout Error]:', error);
    return res.status(400).json({ success: false, error: error.message || 'Failed to reject payout request' });
  }
});

/**
 * Official Platform Receiving Accounts Management (Admin Control Desk)
 * Real Neon PostgreSQL Data & Ledger Integration (Enqu Luxury UI)
 */

router.get('/official-accounts', requireAdmin, async (_req, res) => {
  try {
    const accountsRes = await query(`
      SELECT 
        pa.id,
        pa.provider,
        pa.account_number,
        pa.account_name,
        pa.account_title,
        pa.badge,
        pa.is_active,
        COALESCE(pa.daily_limit, 500000.00) as daily_limit,
        COALESCE(pa.max_per_deposit, 1500.00) as max_per_deposit,
        COALESCE(pa.auto_pause_at_daily_limit, true) as auto_pause_at_daily_limit,
        COALESCE(pa.status, CASE WHEN pa.is_active = true THEN 'Active' ELSE 'Paused' END) as status,
        COALESCE(pa.is_primary, false) as is_primary,
        COALESCE(pa.is_verified, true) as is_verified,
        pa.deactivation_reason,
        pa.display_order,
        pa.agent_id,
        pa.created_at,
        pa.updated_at,
        COALESCE(u.full_name, 'Platform account') as agent_name,
        COALESCE(ap.agent_code, 'PLATFORM') as agent_code,
        'Headquarters' as agent_city
      FROM payment_accounts pa
      LEFT JOIN agent_profiles ap ON pa.agent_id = ap.id
      LEFT JOIN users u ON ap.user_id = u.id
      ORDER BY pa.display_order ASC, pa.created_at ASC
    `);

    // Aggregate real turnover from deposit_requests & agent_recharge_requests
    const [playerTodayRes, rechargeTodayRes, volume30dRes, recentDepsRes, auditsRes] = await Promise.all([
      query(`
        SELECT payment_method, COALESCE(SUM(amount), 0) as amt, COUNT(*) as cnt
        FROM deposit_requests
        WHERE status = 'approved' AND created_at >= CURRENT_DATE
        GROUP BY payment_method
      `),
      query(`
        SELECT payment_method, COALESCE(SUM(amount), 0) as amt, COUNT(*) as cnt
        FROM agent_recharge_requests
        WHERE status = 'approved' AND created_at >= CURRENT_DATE
        GROUP BY payment_method
      `),
      query(`
        SELECT 
          payment_method, 
          COALESCE(SUM(amount), 0) as amt, 
          COUNT(*) as cnt,
          MAX(created_at) as last_dep
        FROM deposit_requests
        WHERE status = 'approved' AND created_at >= NOW() - INTERVAL '30 days'
        GROUP BY payment_method
      `),
      query(`
        SELECT 
          dr.id,
          dr.amount,
          dr.payment_method,
          dr.transaction_ref,
          dr.created_at,
          COALESCE(u.full_name, u.first_name, 'Player') as player_name
        FROM deposit_requests dr
        LEFT JOIN users u ON dr.user_id = u.id
        WHERE dr.status = 'approved'
        ORDER BY dr.created_at DESC
        LIMIT 100
      `),
      query(`
        SELECT 
          id,
          payment_account_id,
          actor_name,
          action,
          created_at
        FROM payment_account_audit_logs
        ORDER BY created_at DESC
      `)
    ]);

    // Map each account with real metrics
    const accounts = accountsRes.rows.map(acc => {
      const pToday = playerTodayRes.rows.find((r: any) => r.payment_method?.toLowerCase() === acc.provider?.toLowerCase());
      const rToday = rechargeTodayRes.rows.find((r: any) => r.payment_method?.toLowerCase() === acc.provider?.toLowerCase());
      const v30d = volume30dRes.rows.find((r: any) => r.payment_method?.toLowerCase() === acc.provider?.toLowerCase());

      const receivedToday = (parseFloat(pToday?.amt || '0') + parseFloat(rToday?.amt || '0'));
      const total30d = parseFloat(v30d?.amt || '0');
      const count30d = parseInt(v30d?.cnt || '0', 10);
      const avgDeposit = count30d > 0 ? Math.round(total30d / count30d) : 0;
      const lastDeposit = v30d?.last_dep || null;

      const recentDeposits = recentDepsRes.rows
        .filter((d: any) => d.payment_method?.toLowerCase() === acc.provider?.toLowerCase())
        .slice(0, 5)
        .map((d: any) => ({
          id: d.id,
          playerName: d.player_name,
          amount: parseFloat(d.amount),
          ref: d.transaction_ref,
          createdAt: d.created_at
        }));

      const auditLogs = auditsRes.rows
        .filter((l: any) => l.payment_account_id === acc.id)
        .map((l: any) => ({
          id: l.id,
          actor: l.actor_name,
          action: l.action,
          createdAt: l.created_at
        }));

      let currentStatus = acc.status;
      let isActive = acc.is_active;
      const limitNum = parseFloat(acc.daily_limit);

      if (acc.auto_pause_at_daily_limit && currentStatus === 'Active' && receivedToday >= limitNum && limitNum > 0) {
        currentStatus = 'Paused';
        isActive = false;
      }

      return {
        id: acc.id,
        provider: acc.provider,
        accountNumber: acc.account_number,
        accountName: acc.account_name,
        accountTitle: acc.account_title || `${acc.provider.toUpperCase()} OFFICIAL`,
        badge: acc.badge,
        isActive,
        dailyLimit: limitNum,
        maxPerDeposit: parseFloat(acc.max_per_deposit),
        autoPauseAtDailyLimit: !!acc.auto_pause_at_daily_limit,
        status: currentStatus,
        isPrimary: !!acc.is_primary,
        isVerified: !!acc.is_verified,
        deactivationReason: acc.deactivation_reason,
        displayOrder: acc.display_order,
        agentId: acc.agent_id,
        agent: {
          id: acc.agent_id || 'PLATFORM',
          name: acc.agent_name,
          code: acc.agent_code,
          city: acc.agent_city
        },
        receivedToday,
        total30d,
        count30d,
        avgDeposit,
        lastDeposit,
        recentDeposits,
        auditLogs,
        createdAt: acc.created_at,
        updatedAt: acc.updated_at
      };
    });

    const activeCount = accounts.filter(a => a.status === 'Active').length;
    const pausedCount = accounts.filter(a => a.status === 'Paused').length;
    const pendingCount = accounts.filter(a => a.status === 'Pending').length;
    const deactivatedCount = accounts.filter(a => a.status === 'Deactivated').length;
    const nearLimitCount = accounts.filter(a => a.status === 'Active' && (a.receivedToday / a.dailyLimit) >= 0.8).length;

    const totalTodayPlayer = playerTodayRes.rows.reduce((sum: number, r: any) => sum + parseFloat(r.amt || '0'), 0);
    const totalTodayRecharge = rechargeTodayRes.rows.reduce((sum: number, r: any) => sum + parseFloat(r.amt || '0'), 0);
    const totalConfirmedDeposits = playerTodayRes.rows.reduce((sum: number, r: any) => sum + parseInt(r.cnt || '0', 10), 0) +
                                   rechargeTodayRes.rows.reduce((sum: number, r: any) => sum + parseInt(r.cnt || '0', 10), 0);

    return res.json({
      success: true,
      stats: {
        activeCount,
        totalCount: accounts.length,
        pausedCount,
        pendingCount,
        deactivatedCount,
        nearLimitCount,
        receivedToday: totalTodayPlayer + totalTodayRecharge,
        confirmedDepositsToday: totalConfirmedDeposits
      },
      accounts
    });
  } catch (error: any) {
    console.error('❌ [Admin GET Official Accounts Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch official accounts' });
  }
});

/**
 * GET /api/admin/official-accounts/agents
 * Returns active registered agents for assignment dropdown
 */
router.get('/official-accounts/agents', requireAdmin, async (_req, res) => {
  try {
    const agentsRes = await query(`
      SELECT 
        ap.id,
        ap.agent_code,
        u.full_name as name,
        'Addis Ababa' as city
      FROM agent_profiles ap
      JOIN users u ON ap.user_id = u.id
      WHERE ap.status = 'active'
      ORDER BY ap.agent_code ASC
    `);

    const agents = [
      { id: 'PLATFORM', name: 'Platform account', city: 'Headquarters' },
      ...agentsRes.rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        code: r.agent_code,
        city: r.city
      }))
    ];

    return res.json({ success: true, agents });
  } catch (error: any) {
    console.error('❌ [Admin GET Official Account Agents Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to fetch agents for official accounts' });
  }
});

/**
 * POST /api/admin/official-accounts
 * Create new account in unverified status
 */
router.post('/official-accounts', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { 
      provider, 
      accountTitle, 
      accountName, 
      accountNumber, 
      agentId,
      badge, 
      dailyLimit, 
      maxPerDeposit,
      autoPauseAtDailyLimit,
      displayOrder 
    } = req.body;

    if (!provider || !accountNumber || !accountName) {
      return res.status(400).json({ success: false, error: 'Provider, account number, and account name are required' });
    }

    const cleanNumber = String(accountNumber).trim().replace(/\s+/g, '');
    const cleanProvider = String(provider).trim();
    const cleanName = String(accountName).trim();
    const cleanTitle = (accountTitle || `${cleanProvider.toUpperCase()} OFFICIAL`).trim();
    const cleanBadge = (badge || '⚡ Verified Rail').trim();
    const limit = typeof dailyLimit === 'number' && dailyLimit > 0 ? dailyLimit : 50000;
    const maxTx = typeof maxPerDeposit === 'number' && maxPerDeposit > 0 ? maxPerDeposit : 1500;
    const autoPause = autoPauseAtDailyLimit !== false;
    const order = typeof displayOrder === 'number' ? displayOrder : 1;
    const resolvedAgentId = (agentId && agentId !== 'PLATFORM') ? agentId : null;

    // Check duplicate
    const existing = await query(`SELECT id FROM payment_accounts WHERE account_number = $1`, [cleanNumber]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ success: false, error: 'This account number is already registered' });
    }

    const result = await query(
      `INSERT INTO payment_accounts (
        provider, account_title, account_name, account_number, badge, 
        is_active, display_order, daily_limit, max_per_deposit, 
        auto_pause_at_daily_limit, status, is_verified, is_primary, agent_id
      )
      VALUES ($1, $2, $3, $4, $5, false, $6, $7, $8, $9, 'Pending', false, false, $10)
      RETURNING *`,
      [cleanProvider, cleanTitle, cleanName, cleanNumber, cleanBadge, order, limit, maxTx, autoPause, resolvedAgentId]
    );

    const newAccount = result.rows[0];

    // Log to audit trail
    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [newAccount.id, actorName, 'Account added (unverified)']
    );

    io.emit('official_accounts_updated', { account: newAccount, action: 'created' });

    return res.json({
      success: true,
      account: newAccount,
      message: 'Payment account added. Verify it to enable deposits.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Create Official Account Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to create official account' });
  }
});

/**
 * PUT /api/admin/official-accounts/:id
 * Edit account details with number-change re-verification guard
 */
router.put('/official-accounts/:id', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { 
      provider, 
      accountTitle, 
      accountName, 
      accountNumber, 
      agentId,
      badge, 
      dailyLimit, 
      maxPerDeposit,
      autoPauseAtDailyLimit,
      displayOrder,
      changeReason 
    } = req.body;

    const currentRes = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }
    const current = currentRes.rows[0];

    const updates: string[] = [];
    const values: any[] = [];
    let idx = 1;

    let numberOrProviderChanged = false;
    let oldNum = current.account_number;
    let newNum = oldNum;

    if (provider && provider.trim() !== current.provider) {
      updates.push(`provider = $${idx++}`);
      values.push(provider.trim());
      numberOrProviderChanged = true;
    }
    if (accountNumber) {
      newNum = String(accountNumber).trim().replace(/\s+/g, '');
      if (newNum !== current.account_number) {
        updates.push(`account_number = $${idx++}`);
        values.push(newNum);
        numberOrProviderChanged = true;
      }
    }
    if (accountTitle) { updates.push(`account_title = $${idx++}`); values.push(accountTitle.trim()); }
    if (accountName) { updates.push(`account_name = $${idx++}`); values.push(accountName.trim()); }
    if (badge) { updates.push(`badge = $${idx++}`); values.push(badge.trim()); }
    if (typeof dailyLimit === 'number') { updates.push(`daily_limit = $${idx++}`); values.push(dailyLimit); }
    if (typeof maxPerDeposit === 'number') { updates.push(`max_per_deposit = $${idx++}`); values.push(maxPerDeposit); }
    if (typeof autoPauseAtDailyLimit === 'boolean') { updates.push(`auto_pause_at_daily_limit = $${idx++}`); values.push(autoPauseAtDailyLimit); }
    if (typeof displayOrder === 'number') { updates.push(`display_order = $${idx++}`); values.push(displayOrder); }
    if (agentId !== undefined) {
      const resolvedAgent = (agentId && agentId !== 'PLATFORM') ? agentId : null;
      updates.push(`agent_id = $${idx++}`);
      values.push(resolvedAgent);
    }

    if (numberOrProviderChanged) {
      updates.push(`is_verified = false`);
      updates.push(`is_primary = false`);
      if (current.status !== 'Deactivated') {
        updates.push(`status = 'Pending'`);
        updates.push(`is_active = false`);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: 'No fields provided for update' });
    }

    updates.push(`updated_at = NOW()`);
    values.push(id);

    const result = await query(
      `UPDATE payment_accounts SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    const updatedAccount = result.rows[0];
    const actorName = req.user?.username || req.user?.firstName || 'Admin';

    // Audit logs for updates
    if (numberOrProviderChanged) {
      const reasonText = changeReason ? ` (${changeReason})` : '';
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
         VALUES ($1, $2, $3)`,
        [id, actorName, `Number changed from ${oldNum} to ${newNum}${reasonText}`]
      );
    }
    if (dailyLimit && dailyLimit !== parseFloat(current.daily_limit)) {
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
         VALUES ($1, $2, $3)`,
        [id, actorName, `Daily limit updated to ${Number(dailyLimit).toLocaleString()} ETB`]
      );
    }
    if (autoPauseAtDailyLimit !== undefined && autoPauseAtDailyLimit !== current.auto_pause_at_daily_limit) {
      await query(
        `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
         VALUES ($1, $2, $3)`,
        [id, actorName, `Auto-pause ${autoPauseAtDailyLimit ? 'enabled' : 'disabled'}`]
      );
    }

    io.emit('official_accounts_updated', { account: updatedAccount, action: 'updated' });

    return res.json({
      success: true,
      account: updatedAccount,
      message: numberOrProviderChanged ? 'Saved. Verify the new number before it goes live' : 'Account updated successfully'
    });
  } catch (error: any) {
    console.error('❌ [Admin Update Official Account Error]:', error);
    return res.status(500).json({ success: false, error: error.message || 'Failed to update official account' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/toggle
 * 1-Click Receiving switch (Active <=> Paused)
 */
router.patch('/official-accounts/:id/toggle', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const currentRes = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }
    const acc = currentRes.rows[0];

    if (acc.status === 'Pending' || !acc.is_verified) {
      return res.status(400).json({ success: false, error: 'Verify the account first before turning it on' });
    }
    if (acc.status === 'Deactivated') {
      return res.status(400).json({ success: false, error: 'Reactivate the account before enabling receiving' });
    }

    const turningOn = (acc.status !== 'Active');
    const newStatus = turningOn ? 'Active' : 'Paused';
    const newActive = turningOn;

    const result = await query(
      `UPDATE payment_accounts 
       SET status = $1, is_active = $2, updated_at = NOW() 
       WHERE id = $3 
       RETURNING *`,
      [newStatus, newActive, id]
    );

    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, turningOn ? 'Turned on' : 'Turned off']
    );

    io.emit('official_accounts_updated', { account: result.rows[0], action: 'toggled' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: turningOn ? 'Account is now receiving payments' : 'Account is now off'
    });
  } catch (error: any) {
    console.error('❌ [Admin Toggle Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to toggle account status' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/auto-pause
 * Toggle auto-pause at daily limit
 */
router.patch('/official-accounts/:id/auto-pause', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      `UPDATE payment_accounts 
       SET auto_pause_at_daily_limit = NOT auto_pause_at_daily_limit, updated_at = NOW() 
       WHERE id = $1 
       RETURNING *`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }

    const acc = result.rows[0];
    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, `Auto-pause ${acc.auto_pause_at_daily_limit ? 'enabled' : 'disabled'}`]
    );

    io.emit('official_accounts_updated', { account: acc, action: 'updated' });

    return res.json({
      success: true,
      account: acc,
      message: `Auto-pause ${acc.auto_pause_at_daily_limit ? 'enabled' : 'disabled'}`
    });
  } catch (error: any) {
    console.error('❌ [Admin Toggle Auto-Pause Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to update auto-pause' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/verify
 * Mark account as verified after test payment
 */
router.patch('/official-accounts/:id/verify', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      `UPDATE payment_accounts 
       SET is_verified = true, 
           status = CASE WHEN status = 'Pending' THEN 'Paused' ELSE status END,
           updated_at = NOW() 
       WHERE id = $1 
       RETURNING *`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }

    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, 'Verified with a test payment']
    );

    io.emit('official_accounts_updated', { account: result.rows[0], action: 'verified' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: 'Verified. Turn the account on to start receiving deposits.'
    });
  } catch (error: any) {
    console.error('❌ [Admin Verify Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to verify account' });
  }
});

/**
 * PATCH /api/admin/official-accounts/:id/primary
 * Designate account as primary rail for its provider
 */
router.patch('/official-accounts/:id/primary', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const target = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (target.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }
    const acc = target.rows[0];

    // Unset primary on other accounts of same provider
    await query(
      `UPDATE payment_accounts SET is_primary = false, updated_at = NOW() WHERE provider = $1 AND id != $2`,
      [acc.provider, id]
    );

    // Set primary on this account
    const result = await query(
      `UPDATE payment_accounts SET is_primary = true, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id]
    );

    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, `Set as primary ${acc.provider} account`]
    );

    io.emit('official_accounts_updated', { account: result.rows[0], action: 'primary_set' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: `Set as primary ${acc.provider} account`
    });
  } catch (error: any) {
    console.error('❌ [Admin Set Primary Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to set primary account' });
  }
});

/**
 * POST /api/admin/official-accounts/:id/deactivate
 * Deactivate account with reason, promoting next active account if primary
 */
router.post('/official-accounts/:id/deactivate', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const deactReason = String(reason || 'Deactivated by admin').trim();

    const target = await query(`SELECT * FROM payment_accounts WHERE id = $1`, [id]);
    if (target.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }
    const acc = target.rows[0];
    const wasPrimary = acc.is_primary;

    const result = await query(
      `UPDATE payment_accounts 
       SET status = 'Deactivated', is_active = false, is_primary = false, 
           deactivation_reason = $1, updated_at = NOW() 
       WHERE id = $2 
       RETURNING *`,
      [deactReason, id]
    );

    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, `Deactivated: ${deactReason}`]
    );

    // If was primary, promote next active account for that provider
    if (wasPrimary) {
      const nextActive = await query(
        `SELECT id FROM payment_accounts WHERE provider = $1 AND is_active = true AND id != $2 ORDER BY display_order ASC LIMIT 1`,
        [acc.provider, id]
      );
      if (nextActive.rows.length > 0) {
        const nextId = nextActive.rows[0].id;
        await query(`UPDATE payment_accounts SET is_primary = true WHERE id = $1`, [nextId]);
        await query(
          `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
           VALUES ($1, $2, $3)`,
          [nextId, 'System', `Became primary after ${acc.account_number} was deactivated`]
        );
      }
    }

    io.emit('official_accounts_updated', { account: result.rows[0], action: 'deactivated' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: 'Account deactivated'
    });
  } catch (error: any) {
    console.error('❌ [Admin Deactivate Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to deactivate account' });
  }
});

/**
 * POST /api/admin/official-accounts/:id/reactivate
 * Reactivate account back to Paused status
 */
router.post('/official-accounts/:id/reactivate', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      `UPDATE payment_accounts 
       SET status = 'Paused', is_active = false, deactivation_reason = NULL, updated_at = NOW() 
       WHERE id = $1 
       RETURNING *`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }

    const actorName = req.user?.username || req.user?.firstName || 'Admin';
    await query(
      `INSERT INTO payment_account_audit_logs (payment_account_id, actor_name, action)
       VALUES ($1, $2, $3)`,
      [id, actorName, 'Reactivated (paused until turned on)']
    );

    io.emit('official_accounts_updated', { account: result.rows[0], action: 'reactivated' });

    return res.json({
      success: true,
      account: result.rows[0],
      message: 'Reactivated. Turn it on when ready'
    });
  } catch (error: any) {
    console.error('❌ [Admin Reactivate Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to reactivate account' });
  }
});

router.delete('/official-accounts/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      `DELETE FROM payment_accounts WHERE id = $1 RETURNING *`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Official account not found' });
    }

    io.emit('official_accounts_updated', { id, action: 'deleted' });

    return res.json({
      success: true,
      message: 'Official account deleted successfully'
    });
  } catch (error: any) {
    console.error('❌ [Admin Delete Official Account Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to delete official account' });
  }
});

// ── Multi Hot 5 Admin Overview & Spins Ledger (Read-Only) ──────────────────────
router.get('/multi-hot/overview', requireAdmin, async (req, res) => {
  try {
    await ensureMultiHotTable();
    const period = String(req.query.period || 'today').trim().toLowerCase();
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const bounds = resolveEatPeriodBounds(period, from, to);

    const [periodRes, todayRes, bigWinsRes] = await Promise.all([
      query(
        `SELECT
          COUNT(*)::int AS total_spins,
          COUNT(DISTINCT s.user_id)::int AS unique_players,
          COUNT(DISTINCT s.user_id) FILTER (WHERE s.win_amount > 0)::int AS winning_players,
          COALESCE(SUM(s.stake), 0)::numeric(14,2) AS total_wagered,
          COALESCE(SUM(s.win_amount), 0)::numeric(14,2) AS total_payout,
          COUNT(*) FILTER (WHERE s.win_amount > 0)::int AS won_spins,
          COUNT(*) FILTER (WHERE s.status = 'pending_collect')::int AS pending_collect_count,
          COUNT(*) FILTER (WHERE s.gamble_steps > 0)::int AS gamble_count
        FROM multi_hot_spins s
        JOIN users u ON u.id = s.user_id
        WHERE ${realPlayerSql('u')}
          AND s.created_at >= $1::timestamptz
          AND s.created_at <= $2::timestamptz`,
        [bounds.startIso, bounds.endIso]
      ),
      query(`
        SELECT
          COUNT(*)::int AS today_spins,
          COALESCE(SUM(s.stake), 0)::numeric(14,2) AS today_wagered,
          COALESCE(SUM(s.win_amount), 0)::numeric(14,2) AS today_payout
        FROM multi_hot_spins s
        JOIN users u ON u.id = s.user_id
        WHERE ${realPlayerSql('u')}
          AND (s.created_at AT TIME ZONE 'Africa/Addis_Ababa')::date = (NOW() AT TIME ZONE 'Africa/Addis_Ababa')::date
      `),
      query(
        `SELECT
          s.id,
          s.client_spin_id,
          s.stake,
          s.multiplier,
          s.win_amount,
          s.gamble_steps,
          s.status,
          s.created_at,
          u.full_name,
          u.phone
        FROM multi_hot_spins s
        JOIN users u ON u.id = s.user_id
        WHERE s.win_amount > 0
          AND ${realPlayerSql('u')}
          AND s.created_at >= $1::timestamptz
          AND s.created_at <= $2::timestamptz
        ORDER BY s.win_amount DESC, s.created_at DESC
        LIMIT 15`,
        [bounds.startIso, bounds.endIso]
      )
    ]);

    const a = periodRes.rows[0] || {};
    const t = todayRes.rows[0] || {};
    const totalWagered = parseFloat(a.total_wagered || '0');
    const totalPayout = parseFloat(a.total_payout || '0');
    const todayWagered = parseFloat(t.today_wagered || '0');
    const todayPayout = parseFloat(t.today_payout || '0');

    return res.json({
      success: true,
      periodLabel: bounds.label,
      kpis: {
        totalSpins: parseInt(a.total_spins || '0', 10),
        uniquePlayers: parseInt(a.unique_players || '0', 10),
        winningPlayers: parseInt(a.winning_players || '0', 10),
        wonSpins: parseInt(a.won_spins || '0', 10),
        pendingCollectCount: parseInt(a.pending_collect_count || '0', 10),
        gambleCount: parseInt(a.gamble_count || '0', 10),
        totalWagered,
        totalPayout,
        netHouseProfit: Number((totalWagered - totalPayout).toFixed(2)),
        actualRtpPercent: totalWagered > 0 ? Number(((totalPayout / totalWagered) * 100).toFixed(2)) : 0,
        todaySpins: parseInt(t.today_spins || '0', 10),
        todayWagered,
        todayPayout,
        todayProfit: Number((todayWagered - todayPayout).toFixed(2))
      },
      recentBigWins: bigWinsRes.rows.map((r: any) => ({
        id: r.id,
        clientSpinId: r.client_spin_id,
        playerName: r.full_name || 'Player',
        playerPhone: r.phone || '',
        stake: parseFloat(r.stake || '0'),
        multiplier: parseInt(r.multiplier || '1', 10),
        winAmount: parseFloat(r.win_amount || '0'),
        gambleSteps: parseInt(r.gamble_steps || '0', 10),
        status: r.status,
        createdAt: r.created_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin Multi Hot Overview Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to load Multi Hot 5 overview' });
  }
});

router.get('/multi-hot/spins', requireAdmin, async (req, res) => {
  try {
    await ensureMultiHotTable();
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(10, parseInt(String(req.query.limit || '25'), 10) || 25));
    const offset = (page - 1) * limit;
    const status = String(req.query.status || 'all').trim().toLowerCase();
    const search = String(req.query.search || '').trim();
    const period = String(req.query.period || 'today').trim().toLowerCase();
    const from = req.query.from ? String(req.query.from) : undefined;
    const to = req.query.to ? String(req.query.to) : undefined;
    const bounds = resolveEatPeriodBounds(period, from, to);

    const params: any[] = [bounds.startIso, bounds.endIso];
    const conditions: string[] = [
      realPlayerSql('u'),
      `s.created_at >= $1::timestamptz`,
      `s.created_at <= $2::timestamptz`
    ];

    if (status === 'won' || status === 'collected') {
      conditions.push(`s.win_amount > 0`);
    } else if (status === 'lost' || status === 'pending_collect') {
      params.push(status);
      conditions.push(`s.status = $${params.length}`);
    }

    if (search) {
      params.push(`%${search}%`);
      const pIdx = params.length;
      conditions.push(`(COALESCE(u.full_name, '') ILIKE $${pIdx} OR COALESCE(u.phone, '') ILIKE $${pIdx} OR COALESCE(s.client_spin_id, '') ILIKE $${pIdx})`);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;
    const [countRes, rowsRes] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total FROM multi_hot_spins s JOIN users u ON u.id = s.user_id ${whereSql}`, params),
      query(
        `SELECT
           s.id,
           s.client_spin_id,
           s.stake,
           s.multiplier,
           s.win_amount,
           s.gamble_steps,
           s.status,
           s.created_at,
           u.full_name,
           u.phone
         FROM multi_hot_spins s
         JOIN users u ON u.id = s.user_id
         ${whereSql}
         ORDER BY s.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      )
    ]);

    const total = parseInt(countRes.rows[0]?.total || '0', 10);
    return res.json({
      success: true,
      periodLabel: bounds.label,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      spins: rowsRes.rows.map((r: any) => ({
        id: r.id,
        clientSpinId: r.client_spin_id,
        playerName: r.full_name || 'Player',
        playerPhone: r.phone || '',
        stake: parseFloat(r.stake || '0'),
        multiplier: parseInt(r.multiplier || '1', 10),
        winAmount: parseFloat(r.win_amount || '0'),
        gambleSteps: parseInt(r.gamble_steps || '0', 10),
        status: r.status,
        createdAt: r.created_at
      }))
    });
  } catch (error: any) {
    console.error('❌ [Admin Multi Hot Spins Error]:', error);
    return res.status(500).json({ success: false, error: 'Failed to load Multi Hot 5 spins' });
  }
});

export default router;

