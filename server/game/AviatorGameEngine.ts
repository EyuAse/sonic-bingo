/**
 * server/game/AviatorGameEngine.ts
 * Server-authoritative real-time Aviator Crash Engine (100% Real Data Only).
 *
 * Isolation & Safety Guarantees:
 * - Zero edits to BingoGameEngine, KenoGameEngine, or PostgresWalletAdapter.
 * - Uses isolated AviatorWalletAdapter (Real Cash ONLY; AVIATOR_BET_ / AVIATOR_WIN_ / AVIATOR_REFUND_).
 * - Idle-Room DB Guard: writes 0 DB rows when a round has 0 real player bets.
 * - Bandwidth Guard: emits 0 socket ticks/broadcasts when onlinePlayersCount === 0.
 * - Startup Crash Recovery: refunds any orphaned active bets on server boot.
 * - Atomic SQL state transitions (`WHERE status = 'active' RETURNING id`) + per-slot mutex.
 */

import { EventEmitter } from 'events';
import { query } from '../db.ts';
import { aviatorWalletAdapter } from '../db/AviatorWalletAdapter.ts';
import { evaluateGameAccess } from '../services/featureFlags.ts';
import { telegramBotService } from '../services/telegramBotService.ts';
import {
  generateServerSeed,
  sha256Hex,
  computeCrashPoint,
  multiplierAtElapsedMs,
  computeCappedPayout
} from './aviatorMath.ts';

export type AviatorPhase = 'waiting' | 'flying' | 'crashed';
export type AviatorSlotIndex = 0 | 1;

export interface AviatorRealBet {
  id: string;
  roundId: string;
  roundNumber: number;
  userId: string;
  displayName: string;
  slotIndex: AviatorSlotIndex;
  betAmount: number;
  autoCashout: number | null;
  cashoutMultiplier: number | null;
  payoutAmount: number;
  realDeducted: number;
  bonusDeducted: number;
  referenceCode: string;
  status: 'active' | 'cashed_out' | 'lost' | 'refunded' | 'cancelled';
  createdAt: number;
}

export interface AviatorFeedRow {
  id: string;
  av: [string, string];
  nm: string;
  bet: number;
  x: number;
  win: number;
  slotIndex?: number;
}

export interface AviatorRoundHistoryItem {
  roundNumber: number;
  crashPoint: number;
  serverSeedHash: string;
  crashedAt: string;
}

const WAIT_DURATION_MS = 6000;
const CRASH_DISPLAY_MS = 2800;
const TICK_INTERVAL_MS = 180;
const BETS_BROADCAST_COALESCE_MS = 300;
const MAX_FEED_BROADCAST_ROWS = 60;
const SETTLEMENT_CONCURRENCY = 8;

const AVIATOR_AVATARS: ReadonlyArray<[string, string]> = [
  ['😎', '#2563eb'],
  ['🦊', '#ea580c'],
  ['🦁', '#ca8a04'],
  ['🚀', '#9333ea'],
  ['⚡', '#059669'],
  ['💎', '#0891b2'],
  ['🔥', '#dc2626'],
  ['🦅', '#4f46e5']
];

export function maskAviatorPlayerName(rawName: string): string {
  const clean = String(rawName || '').trim().replace(/^@+/, '');
  if (!clean || clean.toLowerCase() === 'player') return 'P***r';
  if (clean.length === 1) return `${clean[0]}***`;
  if (clean.length === 2) return `${clean[0]}***${clean[1]}`;
  return `${clean[0]}***${clean[clean.length - 1]}`;
}

export function aviatorAvatarForUser(seed: string): [string, string] {
  const s = String(seed || 'player');
  let hash = 2166136261;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return AVIATOR_AVATARS[(hash >>> 0) % AVIATOR_AVATARS.length];
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const workerCount = Math.min(limit, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export class AviatorGameEngine extends EventEmitter {
  private phase: AviatorPhase = 'waiting';
  private roundNumber: number = 1;
  private roundId: string = '';
  private roundPersisted: boolean = false;
  private serverSeed: string = '';
  private serverSeedHash: string = '';
  private clientSeed: string = 'sonic-aviator-public';
  private crashPoint: number = 2.0;

  private waitStartedAt: number = Date.now();
  private waitEndsAt: number = Date.now() + WAIT_DURATION_MS;
  private flyStartedAt: number = 0;
  private currentMultiplier: number = 1.0;

  private realBets: Map<string, AviatorRealBet> = new Map(); // key: `${userId}:${slotIndex}`
  private settlingKeys: Set<string> = new Set();
  private betAttemptCounter: Map<string, number> = new Map();
  private prevFeedSnapshot: AviatorFeedRow[] = [];
  private prevTotalBetsCount: number = 0;
  private onlinePlayersCount: number = 0;

  private recentHistory: AviatorRoundHistoryItem[] = [];

  private loopTimer: NodeJS.Timeout | null = null;
  private phaseTimeout: NodeJS.Timeout | null = null;
  private betsBroadcastTimer: NodeJS.Timeout | null = null;
  private initialized: boolean = false;
  private isPaused: boolean = false;

  public setOnlineCount(count: number): void {
    const safeCount = Math.max(0, count);
    if (safeCount !== this.onlinePlayersCount) {
      this.onlinePlayersCount = safeCount;
      this.scheduleBetsBroadcast(false);
    }
  }

  public async initializeFromDatabase(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      // 1. Recover & refund any orphaned active bets from an unexpected server restart
      const orphanRes = await query<any>(
        `SELECT b.id, b.round_id, b.round_number, b.user_id, b.bet_amount, b.real_deducted, b.bonus_deducted, b.reference_code
         FROM aviator_bets b
         WHERE b.status = 'active'`
      );

      if (orphanRes.rows.length > 0) {
        console.warn(`⚠️ [AviatorEngine] Found ${orphanRes.rows.length} orphaned active bets. Refunding safely...`);
        const affectedRounds = new Set<string>();
        for (const row of orphanRes.rows) {
          const claimed = await query(
            `UPDATE aviator_bets SET status = 'refunded', cashed_out_at = CURRENT_TIMESTAMP
             WHERE id = $1 AND status = 'active' RETURNING id`,
            [row.id]
          );
          if (claimed.rows.length === 0) continue;

          affectedRounds.add(row.round_id);
          const realAmt = parseFloat(row.real_deducted || '0');
          const bonusAmt = parseFloat(row.bonus_deducted || '0');
          const fallbackAmt = realAmt + bonusAmt > 0 ? realAmt : parseFloat(row.bet_amount || '0');
          await aviatorWalletAdapter.refundBet(
            row.user_id,
            realAmt + bonusAmt > 0 ? realAmt : fallbackAmt,
            bonusAmt,
            row.round_id,
            row.reference_code || row.id,
            Number(row.round_number || 0),
            'Server Restart Recovery'
          );
        }
        for (const rid of affectedRounds) {
          await query(
            `UPDATE aviator_rounds SET status = 'cancelled', crashed_at = CURRENT_TIMESTAMP WHERE id = $1 AND status != 'crashed'`,
            [rid]
          );
        }
      }

      // 2. Load latest round number & real recent crash history from Neon
      const maxRes = await query<{ max_num: string | null }>(`SELECT MAX(round_number) AS max_num FROM aviator_rounds`);
      const maxNum = parseInt(maxRes.rows[0]?.max_num || '0', 10) || 0;
      this.roundNumber = maxNum + 1;

      const histRes = await query<any>(
        `SELECT round_number, crash_point, server_seed_hash, crashed_at
         FROM aviator_rounds
         WHERE status = 'crashed'
         ORDER BY round_number DESC
         LIMIT 40`
      );
      if (histRes.rows.length > 0) {
        this.recentHistory = histRes.rows.map((r: any) => ({
          roundNumber: Number(r.round_number),
          crashPoint: parseFloat(r.crash_point),
          serverSeedHash: r.server_seed_hash || '',
          crashedAt: r.crashed_at ? new Date(r.crashed_at).toISOString() : new Date().toISOString()
        }));
      }

      // 3. Pre-load previous round that actually had real bets so "Previous" tab is never blank on boot
      const prevRoundRes = await query<any>(
        `SELECT r.id, r.round_number, r.total_bets_count
         FROM aviator_rounds r
         WHERE r.status = 'crashed' AND r.total_bets_count > 0
         ORDER BY r.round_number DESC
         LIMIT 1`
      );
      if (prevRoundRes.rows.length > 0) {
        const pr = prevRoundRes.rows[0];
        const prevBetsRes = await query<any>(
          `SELECT b.id, b.user_id, b.slot_index, b.bet_amount, b.cashout_multiplier, b.payout_amount,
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
          [pr.id]
        );
        this.prevFeedSnapshot = prevBetsRes.rows.map((r: any) => ({
          id: r.id,
          av: aviatorAvatarForUser(String(r.user_id || r.id)),
          nm: maskAviatorPlayerName(String(r.player_identifier || 'Player')),
          bet: parseFloat(r.bet_amount || '0'),
          x: parseFloat(r.cashout_multiplier || '0'),
          win: parseFloat(r.payout_amount || '0'),
          slotIndex: Number(r.slot_index || 0)
        }));
        this.prevTotalBetsCount = Number(pr.total_bets_count || this.prevFeedSnapshot.length);
      }
    } catch (err: any) {
      console.warn('⚠️ [AviatorEngine] DB init fallback (continuing safely):', err?.message || err);
    }

    this.startWaitingPhase();
  }

  private startWaitingPhase(): void {
    this.clearTimers();
    this.phase = 'waiting';
    this.roundPersisted = false;
    this.roundId = '';
    this.realBets.clear();
    this.settlingKeys.clear();
    this.betAttemptCounter.clear();

    this.serverSeed = generateServerSeed();
    this.serverSeedHash = sha256Hex(this.serverSeed);
    this.crashPoint = computeCrashPoint(this.serverSeed, this.clientSeed, this.roundNumber);

    this.currentMultiplier = 1.0;
    this.waitStartedAt = Date.now();
    this.waitEndsAt = this.waitStartedAt + WAIT_DURATION_MS;

    // Global room state omits myBets & heavy history/prevBets arrays
    if (this.onlinePlayersCount > 0) {
      this.emit('state', this.getStateBroadcastPayload());
      this.scheduleBetsBroadcast(true);
    }

    if (this.isPaused) {
      this.waitEndsAt = Date.now();
      return;
    }

    this.phaseTimeout = setTimeout(() => {
      this.startFlyingPhase();
    }, WAIT_DURATION_MS);
  }

  private async startFlyingPhase(): Promise<void> {
    this.clearTimers();
    this.phase = 'flying';
    this.flyStartedAt = Date.now();
    this.currentMultiplier = 1.0;

    if (this.roundPersisted && this.roundId) {
      query(`UPDATE aviator_rounds SET status = 'flying' WHERE id = $1`, [this.roundId]).catch(() => {});
    }

    if (this.onlinePlayersCount > 0) {
      this.emit('state', this.getStateBroadcastPayload());
    }

    if (this.crashPoint <= 1.0) {
      await this.handleCrash();
      return;
    }

    this.loopTimer = setInterval(() => {
      this.onFlightTick().catch((err) => {
        console.error('❌ [AviatorEngine] Tick error:', err);
      });
    }, TICK_INTERVAL_MS);
  }

  private async onFlightTick(): Promise<void> {
    if (this.phase !== 'flying') return;

    const elapsedMs = Date.now() - this.flyStartedAt;
    const nextMult = multiplierAtElapsedMs(elapsedMs);

    if (nextMult >= this.crashPoint) {
      await this.processAutoCashouts(this.crashPoint);
      await this.handleCrash();
      return;
    }

    this.currentMultiplier = nextMult;
    await this.processAutoCashouts(this.currentMultiplier);

    // Bandwidth guard: never broadcast tick JSON if nobody is watching Aviator
    if (this.onlinePlayersCount > 0) {
      this.emit('tick', {
        roundNumber: this.roundNumber,
        multiplier: this.currentMultiplier,
        elapsedMs
      });
    }
  }

  private async processAutoCashouts(upToMultiplier: number): Promise<void> {
    const candidates: AviatorRealBet[] = [];
    for (const bet of this.realBets.values()) {
      if (
        bet.status === 'active' &&
        bet.autoCashout !== null &&
        bet.autoCashout >= 1.01 &&
        bet.autoCashout <= upToMultiplier &&
        bet.autoCashout < this.crashPoint
      ) {
        candidates.push(bet);
      }
    }

    await runWithConcurrency(candidates, SETTLEMENT_CONCURRENCY, async (bet) => {
      await this.cashoutBet(bet.userId, bet.slotIndex, bet.autoCashout!);
    });
  }

  private async handleCrash(): Promise<void> {
    if (this.phase === 'crashed') return;
    this.clearTimers();
    this.phase = 'crashed';
    this.currentMultiplier = this.crashPoint;

    let totalWagered = 0;
    let totalPayout = 0;
    let realBetsCount = 0;

    for (const bet of this.realBets.values()) {
      if (bet.status === 'cancelled' || bet.status === 'refunded') continue;
      realBetsCount++;
      totalWagered += bet.betAmount;
      if (bet.status === 'cashed_out') {
        totalPayout += bet.payoutAmount;
      } else if (bet.status === 'active') {
        bet.status = 'lost';
      }
    }

    // Idle-Room DB Guard: ONLY write to Neon if >= 1 real bet was placed in this round
    if (this.roundPersisted && this.roundId) {
      try {
        await query(
          `UPDATE aviator_bets SET status = 'lost' WHERE round_id = $1 AND status = 'active'`,
          [this.roundId]
        );
        await query(
          `UPDATE aviator_rounds
           SET status = 'crashed',
               total_bets_count = $1,
               total_wagered = $2,
               total_payout = $3,
               crashed_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [realBetsCount, Number(totalWagered.toFixed(2)), Number(totalPayout.toFixed(2)), this.roundId]
        );
      } catch (err: any) {
        console.error('❌ [AviatorEngine] Failed to persist crash settlement:', err?.message || err);
      }
    }

    this.recentHistory.unshift({
      roundNumber: this.roundNumber,
      crashPoint: this.crashPoint,
      serverSeedHash: this.serverSeedHash,
      crashedAt: new Date().toISOString()
    });
    if (this.recentHistory.length > 40) {
      this.recentHistory.length = 40;
    }

    if (realBetsCount > 0) {
      this.prevFeedSnapshot = this.buildRealFeed();
      this.prevTotalBetsCount = realBetsCount;
    }

    if (this.onlinePlayersCount > 0) {
      this.emit('crash', {
        roundNumber: this.roundNumber,
        crashPoint: this.crashPoint,
        serverSeed: this.serverSeed,
        serverSeedHash: this.serverSeedHash,
        history: this.recentHistory.slice(0, 40)
      });
      this.scheduleBetsBroadcast(true, realBetsCount > 0);
    }

    const finishedRoundNumber = this.roundNumber;
    this.phaseTimeout = setTimeout(() => {
      this.roundNumber = finishedRoundNumber + 1;
      this.startWaitingPhase();
    }, CRASH_DISPLAY_MS);
  }

  private async ensureRoundPersisted(): Promise<string> {
    if (this.roundPersisted && this.roundId) return this.roundId;

    const res = await query<{ id: string }>(
      `INSERT INTO aviator_rounds (
        round_number, status, crash_point, server_seed, server_seed_hash, client_seed, nonce
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (round_number) DO UPDATE SET status = EXCLUDED.status
      RETURNING id`,
      [
        this.roundNumber,
        this.phase === 'flying' ? 'flying' : 'waiting',
        this.crashPoint,
        this.serverSeed,
        this.serverSeedHash,
        this.clientSeed,
        this.roundNumber
      ]
    );
    this.roundId = res.rows[0].id;
    this.roundPersisted = true;
    return this.roundId;
  }

  public async placeBet(
    userId: string,
    telegramId: number | string | null,
    displayName: string,
    slotIndex: AviatorSlotIndex,
    betAmount: number,
    autoCashout?: number | null
  ): Promise<{ success: boolean; error?: string; bet?: AviatorRealBet; balanceAfter?: number; bonusAfter?: number }> {
    if (slotIndex !== 0 && slotIndex !== 1) {
      return { success: false, error: 'Invalid bet slot' };
    }
    if (this.phase !== 'waiting') {
      return { success: false, error: 'Betting closed for current flight' };
    }

    const access = await evaluateGameAccess('aviator', userId, telegramId);
    if (!access.playable) {
      return { success: false, error: access.reason || 'Aviator is currently unavailable' };
    }

    const amount = Number(Number(betAmount).toFixed(2));
    if (!Number.isFinite(amount) || amount < access.minBet || amount > access.maxBet) {
      return { success: false, error: `Bet must be between ${access.minBet} and ${access.maxBet} ETB` };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    if (this.settlingKeys.has(key)) {
      return { success: false, error: 'Bet is currently updating' };
    }
    if (this.realBets.has(key) && this.realBets.get(key)!.status === 'active') {
      return { success: false, error: 'Bet already placed in this slot' };
    }

    const rawAuto = autoCashout !== undefined && autoCashout !== null ? Number(autoCashout) : NaN;
    const parsedAuto =
      Number.isFinite(rawAuto) && rawAuto >= 1.01
        ? Math.min(1000.0, Number(rawAuto.toFixed(2)))
        : null;

    const targetRoundNumber = this.roundNumber;
    this.settlingKeys.add(key);

    try {
      if (this.phase !== 'waiting' || this.roundNumber !== targetRoundNumber) {
        return { success: false, error: 'Betting closed for current flight' };
      }

      const roundId = await this.ensureRoundPersisted();
      if (this.phase !== 'waiting' || this.roundNumber !== targetRoundNumber) {
        return { success: false, error: 'Betting closed for current flight' };
      }

      const attempt = (this.betAttemptCounter.get(key) || 0) + 1;
      this.betAttemptCounter.set(key, attempt);
      const idempotencyKey = `r${targetRoundNumber}_u${resolvedId.replace(/-/g, '').slice(0, 12)}_s${slotIndex}_a${attempt}`;
      const debit = await aviatorWalletAdapter.deductBet(resolvedId, amount, roundId, targetRoundNumber, idempotencyKey);

      if (!debit.success) {
        return { success: false, error: debit.error || 'Insufficient balance' };
      }

      // Hard invariant: never allow a zero-cost active bet row (prevents cancel -> re-bet exploit)
      if (debit.alreadyProcessed || ((debit.realDeducted || 0) <= 0 && (debit.bonusDeducted || 0) <= 0)) {
        return { success: false, error: 'Wallet deduction required for bet' };
      }

      // If takeoff or round turnover happened while awaiting Neon DB, immediately refund safely
      if (this.roundNumber !== targetRoundNumber || this.phase === 'crashed') {
        await aviatorWalletAdapter.refundBet(
          resolvedId,
          debit.realDeducted || 0,
          debit.bonusDeducted || 0,
          roundId,
          debit.referenceCode,
          targetRoundNumber,
          'Round Closed Mid-Bet'
        );
        return { success: false, error: 'Betting closed for current flight' };
      }

      const betInsert = await query<{ id: string }>(
        `INSERT INTO aviator_bets (
          round_id, round_number, user_id, slot_index, bet_amount, auto_cashout,
          real_deducted, bonus_deducted, reference_code, is_bonus, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active')
        RETURNING id`,
        [
          roundId,
          targetRoundNumber,
          resolvedId,
          slotIndex,
          amount,
          parsedAuto,
          debit.realDeducted || 0,
          debit.bonusDeducted || 0,
          debit.referenceCode,
          Boolean(debit.usedBonus)
        ]
      );

      const betObj: AviatorRealBet = {
        id: betInsert.rows[0].id,
        roundId,
        roundNumber: targetRoundNumber,
        userId: resolvedId,
        displayName: displayName || 'Player',
        slotIndex,
        betAmount: amount,
        autoCashout: parsedAuto,
        cashoutMultiplier: null,
        payoutAmount: 0,
        realDeducted: debit.realDeducted || 0,
        bonusDeducted: debit.bonusDeducted || 0,
        referenceCode: debit.referenceCode,
        status: 'active',
        createdAt: Date.now()
      };

      this.realBets.set(key, betObj);
      this.scheduleBetsBroadcast(false);

      return {
        success: true,
        bet: betObj,
        balanceAfter: debit.balanceAfter,
        bonusAfter: debit.bonusAfter
      };
    } finally {
      this.settlingKeys.delete(key);
    }
  }

  public async cancelBet(
    userId: string,
    slotIndex: AviatorSlotIndex
  ): Promise<{ success: boolean; error?: string; balanceAfter?: number; bonusAfter?: number }> {
    if (this.phase !== 'waiting') {
      return { success: false, error: 'Cannot cancel after takeoff' };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    const bet = this.realBets.get(key);
    if (!bet || bet.status !== 'active') {
      return { success: false, error: 'No active bet to cancel' };
    }
    if (this.settlingKeys.has(key)) {
      return { success: false, error: 'Bet is currently updating' };
    }

    this.settlingKeys.add(key);
    try {
      if (this.phase !== 'waiting') {
        return { success: false, error: 'Cannot cancel after takeoff' };
      }

      // Atomic DB claim before refund so cancel cannot race with takeoff/settlement
      const claimRes = await query<{ id: string }>(
        `UPDATE aviator_bets SET status = 'cancelled' WHERE id = $1 AND status = 'active' RETURNING id`,
        [bet.id]
      );
      if (claimRes.rows.length === 0) {
        return { success: false, error: 'No active bet to cancel' };
      }

      const refund = await aviatorWalletAdapter.refundBet(
        resolvedId,
        bet.realDeducted,
        bet.bonusDeducted,
        bet.roundId,
        bet.referenceCode,
        bet.roundNumber,
        'Cancelled Before Takeoff'
      );
      if (!refund.success) {
        await query(`UPDATE aviator_bets SET status = 'active' WHERE id = $1 AND status = 'cancelled'`, [bet.id]).catch(() => {});
        return { success: false, error: refund.error || 'Refund failed' };
      }

      bet.status = 'cancelled';
      this.realBets.delete(key);
      const wallet = await aviatorWalletAdapter.getBalance(resolvedId);
      this.scheduleBetsBroadcast(false);
      return { success: true, balanceAfter: wallet.balance, bonusAfter: wallet.bonus };
    } finally {
      this.settlingKeys.delete(key);
    }
  }

  public async cashoutBet(
    userId: string,
    slotIndex: AviatorSlotIndex,
    forcedMultiplier?: number
  ): Promise<{ success: boolean; error?: string; multiplier?: number; payout?: number; balanceAfter?: number; bonusAfter?: number }> {
    if (this.phase !== 'flying') {
      return { success: false, error: 'Round is not in flight' };
    }

    const resolvedId = await aviatorWalletAdapter.resolveUserId(userId);
    const key = `${resolvedId}:${slotIndex}`;
    const bet = this.realBets.get(key);
    if (!bet || bet.status !== 'active') {
      return { success: false, error: 'No active bet in this slot' };
    }
    if (this.settlingKeys.has(key)) {
      return { success: false, error: 'Cashout already in progress' };
    }

    const mult = forcedMultiplier ?? this.currentMultiplier;
    if (mult >= this.crashPoint || mult < 1.0) {
      return { success: false, error: 'Plane already flew away' };
    }

    this.settlingKeys.add(key);
    try {
      if (this.phase !== 'flying') {
        return { success: false, error: 'Round is not in flight' };
      }

      const access = await evaluateGameAccess('aviator', resolvedId, null);
      const maxCap = access.maxPayoutPerTicket || 20000;
      const payout = computeCappedPayout(bet.betAmount, mult, maxCap);
      const cashoutMult = Number(mult.toFixed(2));

      // Atomic DB claim before crediting win so double-cashout / lose races are impossible
      const claimRes = await query<{ id: string }>(
        `UPDATE aviator_bets
         SET status = 'cashed_out', cashout_multiplier = $1, payout_amount = $2, cashed_out_at = CURRENT_TIMESTAMP
         WHERE id = $3 AND status = 'active'
         RETURNING id`,
        [cashoutMult, payout, bet.id]
      );
      if (claimRes.rows.length === 0) {
        return { success: false, error: 'Bet already settled' };
      }

      bet.status = 'cashed_out';
      bet.cashoutMultiplier = cashoutMult;
      bet.payoutAmount = payout;

      const winRef = `${bet.roundNumber}_${resolvedId.slice(0, 8)}_s${slotIndex}`;
      const credit = await aviatorWalletAdapter.creditWin(resolvedId, payout, bet.roundId, winRef, bet.roundNumber);
      if (!credit.success) {
        bet.status = 'active';
        bet.cashoutMultiplier = null;
        bet.payoutAmount = 0;
        await query(
          `UPDATE aviator_bets
           SET status = 'active', cashout_multiplier = NULL, payout_amount = 0, cashed_out_at = NULL
           WHERE id = $1`,
          [bet.id]
        ).catch(() => {});
        return { success: false, error: credit.error || 'Cashout settlement failed' };
      }

      const wallet = await aviatorWalletAdapter.getBalance(resolvedId);

      this.emit('player_cashed_out', {
        userId: resolvedId,
        slotIndex,
        roundNumber: bet.roundNumber,
        multiplier: bet.cashoutMultiplier,
        payout,
        balanceAfter: wallet.balance,
        bonusAfter: wallet.bonus
      });
      this.scheduleBetsBroadcast(false);

      if (bet.bonusDeducted <= 0 && bet.realDeducted > 0 && payout > 0) {
        void telegramBotService
          .announceAviatorWinner({
            userId: resolvedId,
            amount: payout,
            betAmount: bet.betAmount,
            roundNumber: bet.roundNumber,
            multiplier: bet.cashoutMultiplier
          })
          .catch(() => {});
      }

      return {
        success: true,
        multiplier: bet.cashoutMultiplier,
        payout,
        balanceAfter: wallet.balance,
        bonusAfter: wallet.bonus
      };
    } finally {
      this.settlingKeys.delete(key);
    }
  }

  private scheduleBetsBroadcast(immediate: boolean = false, includePrev: boolean = false): void {
    if (this.onlinePlayersCount <= 0) {
      if (this.betsBroadcastTimer) {
        clearTimeout(this.betsBroadcastTimer);
        this.betsBroadcastTimer = null;
      }
      return;
    }

    if (immediate) {
      if (this.betsBroadcastTimer) {
        clearTimeout(this.betsBroadcastTimer);
        this.betsBroadcastTimer = null;
      }
      this.emit('bets_update', this.getBetsBroadcastPayload(includePrev));
      return;
    }

    if (this.betsBroadcastTimer) return;
    this.betsBroadcastTimer = setTimeout(() => {
      this.betsBroadcastTimer = null;
      if (this.onlinePlayersCount > 0) {
        this.emit('bets_update', this.getBetsBroadcastPayload(false));
      }
    }, BETS_BROADCAST_COALESCE_MS);
  }

  private buildRealFeed(limit: number = MAX_FEED_BROADCAST_ROWS): AviatorFeedRow[] {
    return Array.from(this.realBets.values())
      .filter((b) => b.status !== 'cancelled' && b.status !== 'refunded')
      .sort((a, b) => b.betAmount - a.betAmount)
      .slice(0, limit)
      .map((b) => ({
        id: b.id,
        av: aviatorAvatarForUser(b.userId),
        nm: maskAviatorPlayerName(b.displayName),
        bet: b.betAmount,
        x: b.cashoutMultiplier || 0,
        win: b.payoutAmount || 0,
        slotIndex: b.slotIndex
      }));
  }

  public getBetsBroadcastPayload(includePrev: boolean = false) {
    let totalBetsCount = 0;
    let totalWin = 0;
    for (const b of this.realBets.values()) {
      if (b.status === 'cancelled' || b.status === 'refunded') continue;
      totalBetsCount++;
      if (b.payoutAmount) totalWin += b.payoutAmount;
    }

    const allBets = this.buildRealFeed(MAX_FEED_BROADCAST_ROWS);
    const payload: any = {
      allBets,
      totalBetsCount,
      totalWin: Number(totalWin.toFixed(2)),
      onlineCount: this.onlinePlayersCount
    };
    if (includePrev) {
      const prevTotalWin = this.prevFeedSnapshot.reduce((sum, b) => sum + (b.win || 0), 0);
      payload.prevBets = this.prevFeedSnapshot.slice(0, MAX_FEED_BROADCAST_ROWS);
      payload.prevTotalBetsCount = this.prevTotalBetsCount;
      payload.prevTotalWin = Number(prevTotalWin.toFixed(2));
    }
    return payload;
  }

  public getStateBroadcastPayload() {
    const now = Date.now();
    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      serverSeedHash: this.serverSeedHash,
      clientSeed: this.clientSeed,
      multiplier: this.currentMultiplier,
      crashPoint: this.phase === 'crashed' ? this.crashPoint : null,
      waitRemainingMs: this.phase === 'waiting' ? Math.max(0, this.waitEndsAt - now) : 0,
      waitDurationMs: WAIT_DURATION_MS,
      elapsedMs: this.phase === 'flying' ? Math.max(0, now - this.flyStartedAt) : 0,
      onlineCount: this.onlinePlayersCount
    };
  }

  public getUserActiveBets(userId?: string): AviatorRealBet[] {
    if (!userId) return [];
    const results: AviatorRealBet[] = [];
    for (const bet of this.realBets.values()) {
      if (bet.userId === userId) results.push(bet);
    }
    return results;
  }

  public getRecentHistory(): AviatorRoundHistoryItem[] {
    return this.recentHistory.slice(0, 40);
  }

  public getPublicState(userId?: string) {
    const now = Date.now();
    const base: any = {
      phase: this.phase,
      roundNumber: this.roundNumber,
      serverSeedHash: this.serverSeedHash,
      clientSeed: this.clientSeed,
      multiplier: this.currentMultiplier,
      crashPoint: this.phase === 'crashed' ? this.crashPoint : null,
      waitRemainingMs: this.phase === 'waiting' ? Math.max(0, this.waitEndsAt - now) : 0,
      waitDurationMs: WAIT_DURATION_MS,
      elapsedMs: this.phase === 'flying' ? Math.max(0, now - this.flyStartedAt) : 0,
      history: this.recentHistory.slice(0, 40),
      ...this.getBetsBroadcastPayload(true)
    };

    if (userId) {
      base.myBets = this.getUserActiveBets(userId);
    }
    return base;
  }

  public togglePause(paused?: boolean): boolean {
    const next = typeof paused === 'boolean' ? paused : !this.isPaused;
    this.isPaused = next;
    if (!next && this.phase === 'waiting' && !this.phaseTimeout) {
      this.startWaitingPhase();
    }
    return this.isPaused;
  }

  public getAdminLiveSnapshot() {
    let activeBetsCount = 0;
    let totalActiveStakedETB = 0;
    let liveExposureETB = 0;
    let cashedOutCount = 0;
    let totalCashedOutETB = 0;

    for (const bet of this.realBets.values()) {
      if (bet.status === 'cancelled' || bet.status === 'refunded') continue;
      if (bet.status === 'active') {
        activeBetsCount++;
        totalActiveStakedETB += bet.betAmount;
        liveExposureETB += bet.betAmount * this.currentMultiplier;
      } else if (bet.status === 'cashed_out') {
        cashedOutCount++;
        totalCashedOutETB += bet.payoutAmount;
      }
    }

    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      currentMultiplier: this.currentMultiplier,
      crashPoint: this.phase === 'crashed' ? this.crashPoint : null,
      serverSeedHash: this.serverSeedHash,
      onlinePlayers: this.onlinePlayersCount,
      activeBetsCount,
      totalActiveStakedETB: Number(totalActiveStakedETB.toFixed(2)),
      liveExposureETB: Number(liveExposureETB.toFixed(2)),
      cashedOutCount,
      totalCashedOutETB: Number(totalCashedOutETB.toFixed(2)),
      isPaused: this.isPaused,
      theoreticalRtpPercent: 96.5
    };
  }

  private clearTimers(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.phaseTimeout) {
      clearTimeout(this.phaseTimeout);
      this.phaseTimeout = null;
    }
    if (this.betsBroadcastTimer) {
      clearTimeout(this.betsBroadcastTimer);
      this.betsBroadcastTimer = null;
    }
  }
}

export const aviatorEngine = new AviatorGameEngine();
