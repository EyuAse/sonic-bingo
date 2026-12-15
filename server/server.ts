import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import dotenv from 'dotenv';
import { checkDbConnection, query } from './db.ts';

import authRouter from './routes/auth.ts';
import walletRouter from './routes/wallet.ts';
import adminRouter from './routes/admin.ts';
import agentRouter from './routes/agent.ts';
import adminRechargesRouter from './routes/admin_recharges.ts';
import { adminPayoutsRouter } from './routes/admin_payouts.ts';
import { adminCashflowRouter } from './routes/admin_cashflow.ts';
import { adminJackpotsRouter } from './routes/admin_jackpots.ts';
import { publicAffiliatesRouter } from './routes/affiliates_public.ts';
import { affiliatePortalRouter } from './routes/affiliate_portal.ts';
import telegramBotRouter from './routes/telegramBot.ts';
import withdrawalsAdminRouter from './routes/withdrawalsAdmin.ts';
import { webhooksRouter } from './routes/webhooks.ts';
import { setupGameSockets } from './sockets/gameSocket.ts';
import { gameEngine } from './game/BingoGameEngine.ts';
import { kenoEngine } from './game/KenoGameEngine.ts';
import { setupKenoSockets } from './sockets/kenoSocket.ts';
import kenoRouter from './routes/keno.ts';
import { aviatorEngine } from './game/AviatorGameEngine.ts';
import { setupAviatorSockets } from './sockets/aviatorSocket.ts';
import aviatorRouter from './routes/aviator.ts';
import multiHotRouter from './routes/multi_hot.ts';
import { adminAviatorRouter } from './routes/admin_aviator.ts';
import { telegramBotService } from './services/telegramBotService.ts';
import { registerAffiliateEventObserver } from './services/affiliateEventObserver.ts';

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { initSocketIO, io } from './io.ts';
export { io };

const app = express();
const server = http.createServer(app);

// Trust Render's reverse proxy so rate limiting tracks real client IPs
app.set('trust proxy', 1);

const PORT = process.env.PORT || 5000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

// Socket.IO Server Configuration with Mobile-Resilient Keep-Alive (15s timeout prevents cellular drops)
initSocketIO(server, CORS_ORIGIN);

// Setup Multiplayer Game Socket Handlers
setupGameSockets(io);

// Setup Fast Keno Socket Handlers (Strictly room-scoped 'keno_room', zero Bingo overlap)
setupKenoSockets(io, kenoEngine);

// Setup Aviator Socket Handlers (Strictly room-scoped 'aviator:room', zero Bingo/Keno overlap)
setupAviatorSockets(io, aviatorEngine);

// Security & Body Parsers
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({
  origin: CORS_ORIGIN,
  credentials: true
}));

// Origin HTTP Gzip Compression for JSON/API responses (> 512 bytes) before Render meters egress
app.use(compression({
  threshold: 512,
  filter: (req, res) => {
    if (req.path.startsWith('/socket.io')) return false;
    return compression.filter(req, res);
  }
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// In-Memory Health Check Cache (Phase 3 Optimization: 30-second TTL)
// Drops repetitive uptime ping queries from ~5,760/day -> ~2,880/day, saving ~120 MB / 2 days of Neon bandwidth.
let cachedDbHealth: { connected: boolean; latencyMs: number; error?: string; timestamp: number } | null = null;
const HEALTH_CACHE_TTL_MS = 30000; // 30 seconds

// Health Check Endpoint
app.get('/api/health', async (_req, res) => {
  const now = Date.now();
  let dbHealth: { connected: boolean; latencyMs: number; error?: string };

  if (cachedDbHealth && (now - cachedDbHealth.timestamp) < HEALTH_CACHE_TTL_MS) {
    dbHealth = cachedDbHealth;
  } else {
    const freshHealth = await checkDbConnection();
    dbHealth = freshHealth;
    if (freshHealth.connected) {
      cachedDbHealth = { ...freshHealth, timestamp: now };
    } else {
      // Invalidate cache immediately on connection error so recovery is instant
      cachedDbHealth = null;
    }
  }

  res.status(dbHealth.connected ? 200 : 503).json({
    status: dbHealth.connected ? 'healthy' : 'degraded',
    service: 'Sonic Bingo Production API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    database: {
      provider: 'Neon PostgreSQL (Serverless Pooler)',
      connected: dbHealth.connected,
      latencyMs: dbHealth.latencyMs,
      error: dbHealth.error
    }
  });
});

// Maintenance Mode Guard (Can be toggled via MAINTENANCE_MODE=true in Render)
app.use((req, res, next) => {
  if (process.env.MAINTENANCE_MODE !== 'true') {
    return next();
  }

  // Bypass for Admin Desk, Health Check, and Telegram Inbound Webhooks
  if (
    req.path.startsWith('/api/health') ||
    req.path.startsWith('/api/admin') ||
    req.path.startsWith('/admin') ||
    req.path.startsWith('/api/withdrawals-admin') ||
    req.path.startsWith('/api/telegram-webhook') ||
    req.path.startsWith('/api/telegram/webhook') ||
    req.path.startsWith('/telegram-webhook')
  ) {
    return next();
  }

  // API Requests: Return 503 Maintenance JSON
  if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
    return res.status(503).json({
      success: false,
      maintenance: true,
      error: 'ሶኒክ ቢንጎ በጊዜያዊ ጥገና ላይ ነው። ጨዋታዎች ለጊዜው ቆመዋል (Sonic Bingo is under scheduled maintenance).'
    });
  }

  // Browser / Telegram Webview Requests: Serve public/maintenance.html
  const maintenanceFile = path.join(__dirname, '..', 'public', 'maintenance.html');
  if (fs.existsSync(maintenanceFile)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.sendFile(maintenanceFile);
  }

  return res.status(503).send('Sonic Bingo is under scheduled maintenance. We will be back soon.');
});

// Network Health & Diagnostics Endpoint (Open for Admin and Client Status)
app.get('/api/network-health', (_req, res) => {
  res.json({
    success: true,
    metrics: gameEngine.getNetworkMetrics()
  });
});

// Rooms List Endpoint
app.get('/api/rooms', (_req, res) => {
  res.json({
    success: true,
    rooms: gameEngine.getAllRooms()
  });
});

// Progressive Jackpots Endpoint (Public & Client State)
app.get('/api/jackpots', async (_req, res) => {
  try {
    const dbRes = await query(`
      SELECT jp.room_id, jp.balance, jp.seed_amount, jp.last_won_amount, jp.last_won_at, jp.updated_at,
             gr.name as room_name, gr.stake_amount
      FROM jackpot_pool jp
      LEFT JOIN game_rooms gr ON jp.room_id = gr.id
      ORDER BY jp.room_id
    `);

    const jackpots = dbRes.rows.map(row => {
      const liveRoom = gameEngine.getRoom(row.room_id);
      return {
        roomId: row.room_id,
        roomName: row.room_name || liveRoom?.name || row.room_id,
        stakeAmount: liveRoom?.stakeAmount || parseFloat(row.stake_amount || '10'),
        balance: liveRoom?.jackpotPoolBalance !== undefined ? liveRoom.jackpotPoolBalance : parseFloat(row.balance || '0'),
        seedAmount: parseFloat(row.seed_amount || '0'),
        lastWonAmount: parseFloat(row.last_won_amount || '0'),
        lastWonAt: row.last_won_at,
        updatedAt: row.updated_at
      };
    });

    res.json({
      success: true,
      jackpots
    });
  } catch (err: any) {
    console.error('⚠️ [API] Failed to fetch jackpots:', err);
    res.status(500).json({ success: false, error: 'Failed to fetch jackpot data' });
  }
});

// Dual-Engine HTTP Fallback State Sync for Low-Network / Disconnected Devices
app.get('/api/rooms/:id/sync', (req, res) => {
  const room = gameEngine.getRoom(req.params.id);
  if (!room) {
    return res.status(404).json({ success: false, error: 'Room not found' });
  }

  const userId = req.query.userId as string | undefined;
  let userTickets = null;
  let isPreBuy = false;

  if (userId) {
    if (room.tickets.has(userId)) {
      userTickets = room.tickets.get(userId);
    } else if (room.nextRoundTickets && room.nextRoundTickets.has(userId)) {
      userTickets = room.nextRoundTickets.get(userId);
      isPreBuy = true;
    }
  }

  // Compute occupied cartela IDs (same as broadcastRoomState) so HTTP polling matches socket payloads
  const occupiedCartelaIds: number[] = [];
  room.tickets.forEach(list => list.forEach(t => occupiedCartelaIds.push(t.cartelaId)));
  if (room.nextRoundTickets) {
    room.nextRoundTickets.forEach(list => list.forEach(t => occupiedCartelaIds.push(t.cartelaId)));
  }
  if (room.opponentCards && room.opponentCards.length > 0) {
    room.opponentCards.forEach(o => occupiedCartelaIds.push(o.cartelaId));
  }

  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.json({
    success: true,
    roomId: room.id,
    phase: room.phase,
    mode: room.mode || (gameEngine.getRealCartelaCount(room) >= 2 ? 'active' : 'spectating'),
    roundNumber: room.roundNumber,
    cardShuffleSeed: room.cardShuffleSeed,
    lobbyCountdown: room.lobbyCountdown,
    winnerCountdown: room.winnerCountdown,
    stakeAmount: room.stakeAmount,
    totalPot: room.totalPot,
    winnerPayout: room.winnerPayout,
    houseFee: room.houseFee || 0,
    jackpotFee: room.jackpotFee || 0,
    jackpotPool: room.jackpotPoolBalance || 0,
    playersCount: gameEngine.getRoomPlayersCount(room),
    drawnNumbers: room.drawnNumbers,
    totalDrawn: room.drawnNumbers.length,
    currentCall: room.currentCall,
    winResult: room.winResult,
    userTickets,
    isPreBuy,
    waitingForPlayers: room.waitingForPlayers || false,
    waitingForOtherHouses: room.waitingForOtherHouses || false,
    realPlayerCount: gameEngine.getRealCartelaCount(room),
    activeUsersCount: Math.max(room.activeUsers.size, room.activeSockets.size),
    occupiedCartelaIds,
    stakeRoomsSummary: gameEngine.getStakeRoomsSummary(),
    serverTime: Date.now()
  });
});

// Emergency Unstick & Reset Endpoint
app.post('/api/rooms/reset', (req, res) => {
  const roomId = req.query.roomId as string | undefined;
  gameEngine.forceResetRoomToLobby(roomId);
  res.json({ success: true, message: 'Rooms reset to synchronized lobby.' });
});

const resolveRateLimitIp = (req: express.Request): string => {
  const cfIp = req.headers['cf-connecting-ip'];
  const raw = Array.isArray(cfIp) ? cfIp[0] : cfIp;
  const candidate = (raw || req.ip || req.socket?.remoteAddress || '127.0.0.1').split(',')[0].trim();
  // Strip optional IPv4 :port suffix while preserving IPv6 literals
  return /^\d+\.\d+\.\d+\.\d+:\d+$/.test(candidate) ? candidate.split(':')[0] : candidate;
};

// Rate Limiters for DoS and Brute-Force Hardening
const authLimiter = rateLimit({
  windowMs: 2 * 60 * 1000, // 2 minutes
  limit: 30, // Only count failed auth attempts
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(resolveRateLimitIp(req)),
  skip: (req) => req.method === 'GET' && req.path === '/me',
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Too many failed login attempts. Please wait 2 minutes and try again.' }
});

const walletLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 120, // Account for fallback polling during socket disconnection
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(resolveRateLimitIp(req)),
  skip: (req) => req.method === 'GET' && req.path.startsWith('/agents/'),
  message: { success: false, error: 'Too many requests. Please slow down.' }
});

const agentDiscoveryLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 300, // Generous limit for read-only Deposit/Withdraw agent lookup
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(resolveRateLimitIp(req)),
  message: { success: false, error: 'Too many agent lookup requests. Please wait a moment and retry.' }
});

// Mount Routes with Rate Limiting
app.use('/api/auth', authLimiter, authRouter);
app.use('/api/wallet/agents', agentDiscoveryLimiter);
app.use('/api/wallet', walletLimiter, walletRouter);
app.use('/api/agent', agentRouter);
app.use('/api/admin/jackpots', adminJackpotsRouter);
app.use('/api/admin/aviator', adminAviatorRouter);
app.use('/api/admin', adminRouter);
app.use('/api/admin/agent-recharges', adminRechargesRouter);
app.use('/api/admin/agent-payouts', adminPayoutsRouter);
app.use('/api/admin/cashflow', adminCashflowRouter);
app.use('/api/affiliates', publicAffiliatesRouter);
app.use('/api/affiliate-portal', affiliatePortalRouter);
app.use('/api/admin/telegram', telegramBotRouter);
app.use('/api/telegram', telegramBotRouter);
app.use('/api/withdrawals-admin', withdrawalsAdminRouter);
app.use('/api/webhooks', webhooksRouter);

// Public endpoint for live dynamic bonus & reward configuration
app.get('/api/public/bonus-config', async (_req, res) => {
  try {
    const r = await query(`SELECT * FROM bonus_reward_settings WHERE id = 1`);
    const s = r.rows[0] || {};
    return res.json({
      success: true,
      regBonusEnabled: Boolean(s.reg_bonus_enabled),
      regBonusAmount: parseFloat(s.reg_bonus_amount || '50'),
      regBonusExpiresDays: parseInt(s.reg_bonus_expires_days || '0', 10),
      refBonusEnabled: Boolean(s.ref_bonus_enabled),
      refBonusPercent: parseFloat(s.ref_bonus_percent || '10'),
      refMinDeposit: parseFloat(s.ref_min_deposit || '50'),
      refMaxCap: parseFloat(s.ref_max_cap || '500'),
      coinEarningEnabled: Boolean(s.coin_earning_enabled),
      coinEarningRate: parseFloat(s.coin_earning_rate || '1.5'),
      coinRedemptionCoinsPerBlock: parseInt(s.coin_redemption_coins_per_block || '1000', 10),
      coinRedemptionRewardEtb: parseFloat(s.coin_redemption_reward_etb || '10'),
      coinRedemptionMinCoins: parseInt(s.coin_redemption_min_coins || '1000', 10),
      coinCreditTarget: s.coin_credit_target || 'Bonus wallet'
    });
  } catch (err: any) {
    console.error('❌ [Public Bonus Config Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch bonus config' });
  }
});

// Public endpoint for live Progressive Jackpot details & real recent winners (per room)
app.get('/api/public/jackpot-details', async (req, res) => {
  try {
    const rawRoomId = typeof req.query.roomId === 'string' ? req.query.roomId.trim() : 'room-10';
    const normalizedRoomId = ['room-10', 'room-20', 'room-50', 'room-100'].includes(rawRoomId)
      ? rawRoomId
      : 'room-10';
    const ROOM_JACKPOT_TARGETS: Record<string, number> = {
      'room-10': 500,
      'room-20': 1000,
      'room-50': 2500,
      'room-100': 5000
    };
    const targetThreshold = ROOM_JACKPOT_TARGETS[normalizedRoomId] ?? 500;

    const liveRoom = gameEngine.getRoom(normalizedRoomId);
    let poolBal = liveRoom?.jackpotPoolBalance;

    if (poolBal === undefined || isNaN(poolBal)) {
      const poolRes = await query(
        normalizedRoomId === 'room-10'
          ? `SELECT room_id, balance, last_won_amount, last_won_at
             FROM jackpot_pool
             WHERE room_id IN ('room-10', 'arena')
             ORDER BY updated_at DESC
             LIMIT 1`
          : `SELECT room_id, balance, last_won_amount, last_won_at
             FROM jackpot_pool
             WHERE room_id = $1
             LIMIT 1`,
        normalizedRoomId === 'room-10' ? [] : [normalizedRoomId]
      );
      const poolRow = poolRes.rows[0];
      poolBal = poolRow ? parseFloat(poolRow.balance || '0') : 0;
    }

    const winnersRes = await query(
      normalizedRoomId === 'room-10'
        ? `SELECT jw.id, jw.amount, jw.won_at, jw.balls_count,
                  COALESCE(jw.winner_name, u.full_name, 'Player') as winner_name
           FROM jackpot_winners jw
           LEFT JOIN users u ON jw.user_id = u.id
           WHERE jw.room_id IN ('room-10', 'room_10', 'arena')
           ORDER BY jw.won_at DESC
           LIMIT 5`
        : `SELECT jw.id, jw.amount, jw.won_at, jw.balls_count,
                  COALESCE(jw.winner_name, u.full_name, 'Player') as winner_name
           FROM jackpot_winners jw
           LEFT JOIN users u ON jw.user_id = u.id
           WHERE jw.room_id = $1
           ORDER BY jw.won_at DESC
           LIMIT 5`,
      normalizedRoomId === 'room-10' ? [] : [normalizedRoomId]
    );

    return res.json({
      success: true,
      roomId: normalizedRoomId,
      poolBalance: poolBal,
      targetThreshold,
      recentWinners: winnersRes.rows.map(w => ({
        id: w.id,
        winnerName: w.winner_name,
        amount: parseFloat(w.amount || '0'),
        ballsCount: w.balls_count,
        wonAt: w.won_at
      }))
    });
  } catch (err: any) {
    console.error('❌ [Public Jackpot Details Error]:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch jackpot details' });
  }
});

// Fast Keno REST Endpoints (Isolated /api/keno/*)
app.use('/api/keno', kenoRouter);

// Aviator REST Endpoints (Isolated /api/aviator/*)
app.use('/api/aviator', aviatorRouter);
app.use('/api/multi-hot', multiHotRouter);

// Public Inbound Telegram Webhook aliases (accepts /api/telegram-webhook, /api/telegram/webhook, /telegram-webhook)
app.post(['/api/telegram-webhook', '/api/telegram/webhook', '/telegram-webhook'], async (req, res) => {
  try {
    await telegramBotService.handleWebhookUpdate(req.body);
    return res.status(200).send('OK');
  } catch (err) {
    console.warn('Telegram webhook warning:', err);
    return res.status(200).send('OK');
  }
});

// Production Edge Shield: Offload all static frontend & asset traffic to Cloudflare CDN to preserve 0 MB Render bandwidth
const distPath = path.join(__dirname, '../dist');
const cloudflareFrontendUrl = (process.env.CLOUDFLARE_FRONTEND_URL || '').replace(/\/+$/, '');

if (cloudflareFrontendUrl) {
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api') ||
      req.path.startsWith('/socket.io') ||
      req.path.startsWith('/telegram-webhook')
    ) {
      return next();
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const targetUrl = `${cloudflareFrontendUrl}${req.url}`;
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.redirect(301, targetUrl);
    }
    next();
  });
} else if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api') ||
      req.path.startsWith('/socket.io') ||
      req.path.startsWith('/telegram-webhook')
    ) {
      return next();
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return res.sendFile(path.join(distPath, 'index.html'));
    }
    next();
  });
}

// Global Error Handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('❌ [Unhandled Express Error]:', err);
  res.status(err.status || 500).json({
    success: false,
    error: err.message || 'Internal Server Error'
  });
});

// Start Server
if (process.env.NODE_ENV !== 'test') {
  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`ℹ️ [Sonic Bingo Server] Port ${PORT} is already in use by primary instance.`);
    } else {
      console.error('❌ [Server Error]:', err);
    }
  });

  server.listen(PORT, () => {
    console.log(`🚀 [Sonic Bingo Server] Running on http://localhost:${PORT}`);
    console.log(`📊 [Neon PostgreSQL] Connection Pool Active`);
    console.log(`🎮 [Bingo Engine] 4 Game Rooms Initialized`);
    query(`
      CREATE TABLE IF NOT EXISTS agent_cashout_vouchers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        voucher_code VARCHAR(20) UNIQUE NOT NULL,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 50 AND amount <= 5000),
        status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'redeemed', 'cancelled', 'expired')),
        redeemed_by_agent_id UUID REFERENCES agent_profiles(id),
        redeemed_at TIMESTAMPTZ,
        agent_commission_earned NUMERIC(12, 2) DEFAULT 0.00,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMPTZ DEFAULT (CURRENT_TIMESTAMP + INTERVAL '24 hours')
      );
      CREATE INDEX IF NOT EXISTS idx_vouchers_code ON agent_cashout_vouchers(voucher_code);
      CREATE INDEX IF NOT EXISTS idx_vouchers_user ON agent_cashout_vouchers(user_id);
      CREATE INDEX IF NOT EXISTS idx_vouchers_status ON agent_cashout_vouchers(status);
      ALTER TABLE agent_profiles ADD COLUMN IF NOT EXISTS cashout_commission_rate NUMERIC(5, 2) DEFAULT 1.50;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_test_account BOOLEAN NOT NULL DEFAULT FALSE;
      UPDATE users
      SET is_test_account = TRUE
      WHERE is_test_account = FALSE
        AND (
          id::text LIKE '0654c6a1%'
          OR phone = '0947017777'
          OR LOWER(COALESCE(telegram_username, '')) = 'troy019'
          OR UPPER(COALESCE(full_name, '')) = 'NATAN'
        );
      ALTER TABLE game_tickets ADD COLUMN IF NOT EXISTS cash_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
      ALTER TABLE game_tickets ADD COLUMN IF NOT EXISTS bonus_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
      ALTER TABLE game_tickets ADD COLUMN IF NOT EXISTS is_bonus BOOLEAN NOT NULL DEFAULT FALSE;
      UPDATE game_tickets gt
      SET
        is_bonus = NOT EXISTS (
          SELECT 1 FROM deposit_requests dr WHERE dr.user_id = gt.user_id AND dr.status = 'approved' AND dr.created_at <= gt.created_at
          UNION ALL
          SELECT 1 FROM agent_deposit_requests adr WHERE adr.player_id = gt.user_id AND adr.status = 'approved' AND adr.created_at <= gt.created_at
        ),
        cash_amount = CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM deposit_requests dr WHERE dr.user_id = gt.user_id AND dr.status = 'approved' AND dr.created_at <= gt.created_at
            UNION ALL
            SELECT 1 FROM agent_deposit_requests adr WHERE adr.player_id = gt.user_id AND adr.status = 'approved' AND adr.created_at <= gt.created_at
          ) THEN 0
          ELSE gt.bet_amount
        END,
        bonus_amount = CASE
          WHEN NOT EXISTS (
            SELECT 1 FROM deposit_requests dr WHERE dr.user_id = gt.user_id AND dr.status = 'approved' AND dr.created_at <= gt.created_at
            UNION ALL
            SELECT 1 FROM agent_deposit_requests adr WHERE adr.player_id = gt.user_id AND adr.status = 'approved' AND adr.created_at <= gt.created_at
          ) THEN gt.bet_amount
          ELSE 0
        END
      WHERE gt.cash_amount = 0 AND gt.bonus_amount = 0 AND gt.bet_amount > 0;
      CREATE TABLE IF NOT EXISTS aviator_rounds (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        round_number BIGSERIAL UNIQUE NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'flying', 'crashed', 'cancelled')),
        crash_point NUMERIC(10, 2) NOT NULL CHECK (crash_point >= 1.00),
        server_seed VARCHAR(128) NOT NULL,
        server_seed_hash VARCHAR(64) NOT NULL,
        client_seed VARCHAR(64) NOT NULL DEFAULT 'sonic-aviator-public',
        nonce BIGINT NOT NULL,
        total_bets_count INT NOT NULL DEFAULT 0,
        total_wagered NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        total_payout NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        crashed_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_aviator_rounds_round_number ON aviator_rounds(round_number DESC);
      CREATE INDEX IF NOT EXISTS idx_aviator_rounds_status ON aviator_rounds(status);
      CREATE INDEX IF NOT EXISTS idx_aviator_rounds_crashed_at ON aviator_rounds(crashed_at DESC);
      CREATE TABLE IF NOT EXISTS aviator_bets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        round_id UUID NOT NULL REFERENCES aviator_rounds(id) ON DELETE CASCADE,
        round_number BIGINT NOT NULL,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index SMALLINT NOT NULL DEFAULT 0 CHECK (slot_index IN (0, 1)),
        bet_amount NUMERIC(12, 2) NOT NULL CHECK (bet_amount >= 1.00 AND bet_amount <= 10000.00),
        auto_cashout NUMERIC(10, 2),
        cashout_multiplier NUMERIC(10, 2),
        payout_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        real_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        bonus_deducted NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        reference_code VARCHAR(100) NOT NULL DEFAULT '',
        is_bonus BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cashed_out', 'lost', 'refunded', 'cancelled')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        cashed_out_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_id ON aviator_bets(round_id);
      CREATE INDEX IF NOT EXISTS idx_aviator_bets_round_number ON aviator_bets(round_number DESC);
      CREATE INDEX IF NOT EXISTS idx_aviator_bets_user_id ON aviator_bets(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aviator_bets_status ON aviator_bets(status);
      CREATE INDEX IF NOT EXISTS idx_aviator_bets_payout ON aviator_bets(payout_amount DESC) WHERE status = 'cashed_out';
      CREATE TABLE IF NOT EXISTS game_feature_flags (
        game_key VARCHAR(50) PRIMARY KEY,
        status VARCHAR(20) NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled', 'canary', 'enabled', 'maintenance')),
        rollout_percent INT NOT NULL DEFAULT 0 CHECK (rollout_percent BETWEEN 0 AND 100),
        allowed_user_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        min_bet NUMERIC(10, 2) NOT NULL DEFAULT 2.00,
        max_bet NUMERIC(10, 2) NOT NULL DEFAULT 500.00,
        max_payout_per_ticket NUMERIC(12, 2) NOT NULL DEFAULT 20000.00,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO game_feature_flags (game_key, status, rollout_percent, allowed_user_ids, min_bet, max_bet, max_payout_per_ticket)
      VALUES ('aviator', 'disabled', 0, '[]'::jsonb, 1.00, 500.00, 20000.00)
      ON CONFLICT (game_key) DO NOTHING;
    `).catch(err => console.warn('⚠️ [DB Schema] Agent vouchers / test_account / Aviator auto-migration deferred:', err.message || err));
    telegramBotService.healBroadcastSequence().catch(err => {
      console.warn('⚠️ [TelegramBotService] Sequence auto-sync deferred:', err.message || err);
    });
    telegramBotService.setMyCommands().catch(err => {
      console.warn('⚠️ [TelegramBotService] Auto-sync bot commands deferred:', err.message || err);
    });
    telegramBotService.setChatMenuButton('web_app').catch(err => {
      console.warn('⚠️ [TelegramBotService] Auto-sync chat menu button deferred:', err.message || err);
    });
    telegramBotService.setWebhook().catch(err => {
      console.warn('⚠️ [TelegramBotService] Auto-sync webhook deferred:', err.message || err);
    });
    kenoEngine.initializeFromDatabase().catch(err => {
      console.warn('⚠️ [Fast Keno Engine] DB initialization deferred:', err.message || err);
    });
    aviatorEngine.initializeFromDatabase().catch(err => {
      console.warn('⚠️ [Aviator Engine] DB initialization deferred:', err.message || err);
    });
    registerAffiliateEventObserver();
  });
}

export { app, server };
