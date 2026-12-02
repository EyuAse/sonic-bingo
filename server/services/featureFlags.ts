/**
 * server/services/featureFlags.ts
 * Database-backed feature flag & canary rollout evaluator for additive games (e.g. Aviator).
 * Caches flags in RAM for 10 seconds to keep Neon read bandwidth negligible.
 */

import { query } from '../db.ts';

export type FeatureFlagStatus = 'disabled' | 'canary' | 'enabled' | 'maintenance';

export interface GameFeatureFlag {
  gameKey: string;
  status: FeatureFlagStatus;
  rolloutPercent: number;
  allowedUserIds: string[];
  minBet: number;
  maxBet: number;
  maxPayoutPerTicket: number;
  updatedAt?: string;
}

export interface GameAccessDecision {
  visible: boolean;
  playable: boolean;
  status: FeatureFlagStatus;
  reason?: string;
  minBet: number;
  maxBet: number;
  maxPayoutPerTicket: number;
}

const DEFAULT_FLAG: GameFeatureFlag = {
  gameKey: 'aviator',
  status: 'disabled',
  rolloutPercent: 0,
  allowedUserIds: [],
  minBet: 1.0,
  maxBet: 500.0,
  maxPayoutPerTicket: 20000.0
};

const CACHE_TTL_MS = 10000;
const flagCache = new Map<string, { flag: GameFeatureFlag; fetchedAt: number }>();

function deterministicBucket(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

function getGameDisplayName(gameKey: string): string {
  if (gameKey === 'aviator') return 'Aviator';
  if (gameKey === 'fast-keno') return 'Fast Keno';
  return gameKey;
}

export function invalidateFeatureFlagCache(gameKey?: string): void {
  if (gameKey) flagCache.delete(gameKey);
  else flagCache.clear();
}

export async function getFeatureFlag(gameKey: string = 'aviator'): Promise<GameFeatureFlag> {
  const cached = flagCache.get(gameKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.flag;
  }

  try {
    const res = await query<any>(
      `SELECT game_key, status, rollout_percent, allowed_user_ids, min_bet, max_bet, max_payout_per_ticket, updated_at
       FROM game_feature_flags
       WHERE game_key = $1
       LIMIT 1`,
      [gameKey]
    );

    if (res.rows.length === 0) {
      const fallback = { ...DEFAULT_FLAG, gameKey };
      flagCache.set(gameKey, { flag: fallback, fetchedAt: Date.now() });
      return fallback;
    }

    const row = res.rows[0];
    const allowedRaw = Array.isArray(row.allowed_user_ids) ? row.allowed_user_ids : [];
    const flag: GameFeatureFlag = {
      gameKey: row.game_key,
      status: (row.status || 'disabled') as FeatureFlagStatus,
      rolloutPercent: Math.max(0, Math.min(100, parseInt(String(row.rollout_percent ?? 0), 10) || 0)),
      allowedUserIds: allowedRaw.map((v: any) => String(v).trim()).filter(Boolean),
      minBet: parseFloat(row.min_bet || '1.00'),
      maxBet: parseFloat(row.max_bet || '500.00'),
      maxPayoutPerTicket: parseFloat(row.max_payout_per_ticket || '20000.00'),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined
    };

    flagCache.set(gameKey, { flag, fetchedAt: Date.now() });
    return flag;
  } catch {
    // Safe fail-closed default if migration table hasn't been applied yet
    return { ...DEFAULT_FLAG, gameKey };
  }
}

export async function evaluateGameAccess(
  gameKey: string,
  userId?: string | null,
  telegramId?: number | string | null
): Promise<GameAccessDecision> {
  const flag = await getFeatureFlag(gameKey);
  const gameName = getGameDisplayName(gameKey);
  const candidates = [userId, telegramId].map(v => (v !== undefined && v !== null ? String(v).trim() : '')).filter(Boolean);
  const isAllowlisted = candidates.some(id => flag.allowedUserIds.includes(id));

  if (flag.status === 'disabled') {
    return {
      visible: false,
      playable: false,
      status: flag.status,
      reason: `${gameName} is currently disabled`,
      minBet: flag.minBet,
      maxBet: flag.maxBet,
      maxPayoutPerTicket: flag.maxPayoutPerTicket
    };
  }

  if (flag.status === 'maintenance') {
    return {
      visible: isAllowlisted,
      playable: false,
      status: flag.status,
      reason: `${gameName} is temporarily paused for maintenance`,
      minBet: flag.minBet,
      maxBet: flag.maxBet,
      maxPayoutPerTicket: flag.maxPayoutPerTicket
    };
  }

  if (flag.status === 'canary') {
    return {
      visible: isAllowlisted,
      playable: isAllowlisted,
      status: flag.status,
      reason: isAllowlisted ? undefined : `${gameName} is in private canary testing`,
      minBet: flag.minBet,
      maxBet: flag.maxBet,
      maxPayoutPerTicket: flag.maxPayoutPerTicket
    };
  }

  // status === 'enabled'
  if (isAllowlisted || flag.rolloutPercent >= 100) {
    return {
      visible: true,
      playable: true,
      status: flag.status,
      minBet: flag.minBet,
      maxBet: flag.maxBet,
      maxPayoutPerTicket: flag.maxPayoutPerTicket
    };
  }

  if (flag.rolloutPercent <= 0 || candidates.length === 0) {
    return {
      visible: false,
      playable: false,
      status: flag.status,
      reason: 'Gradual rollout in progress',
      minBet: flag.minBet,
      maxBet: flag.maxBet,
      maxPayoutPerTicket: flag.maxPayoutPerTicket
    };
  }

  const bucket = deterministicBucket(candidates[0]);
  const inRollout = bucket < flag.rolloutPercent;
  return {
    visible: inRollout,
    playable: inRollout,
    status: flag.status,
    reason: inRollout ? undefined : 'Gradual rollout in progress',
    minBet: flag.minBet,
    maxBet: flag.maxBet,
    maxPayoutPerTicket: flag.maxPayoutPerTicket
  };
}

export async function updateFeatureFlag(
  gameKey: string,
  patch: {
    status?: FeatureFlagStatus;
    rolloutPercent?: number;
    allowedUserIds?: string[];
    minBet?: number;
    maxBet?: number;
    maxPayoutPerTicket?: number;
  }
): Promise<GameFeatureFlag> {
  const current = await getFeatureFlag(gameKey);

  const nextStatus: FeatureFlagStatus = patch.status || current.status;
  const nextRollout =
    typeof patch.rolloutPercent === 'number'
      ? Math.max(0, Math.min(100, Math.round(patch.rolloutPercent)))
      : current.rolloutPercent;
  const nextAllowed = Array.isArray(patch.allowedUserIds)
    ? Array.from(new Set(patch.allowedUserIds.map(v => String(v).trim()).filter(Boolean)))
    : current.allowedUserIds;
  const nextMinBet = typeof patch.minBet === 'number' && patch.minBet >= 1 ? Number(patch.minBet.toFixed(2)) : current.minBet;
  const nextMaxBet = typeof patch.maxBet === 'number' && patch.maxBet >= nextMinBet ? Number(patch.maxBet.toFixed(2)) : current.maxBet;
  const nextMaxPayout =
    typeof patch.maxPayoutPerTicket === 'number' && patch.maxPayoutPerTicket >= 100
      ? Number(patch.maxPayoutPerTicket.toFixed(2))
      : current.maxPayoutPerTicket;

  await query(
    `INSERT INTO game_feature_flags (
       game_key, status, rollout_percent, allowed_user_ids, min_bet, max_bet, max_payout_per_ticket, updated_at
     ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, CURRENT_TIMESTAMP)
     ON CONFLICT (game_key) DO UPDATE SET
       status = EXCLUDED.status,
       rollout_percent = EXCLUDED.rollout_percent,
       allowed_user_ids = EXCLUDED.allowed_user_ids,
       min_bet = EXCLUDED.min_bet,
       max_bet = EXCLUDED.max_bet,
       max_payout_per_ticket = EXCLUDED.max_payout_per_ticket,
       updated_at = CURRENT_TIMESTAMP`,
    [gameKey, nextStatus, nextRollout, JSON.stringify(nextAllowed), nextMinBet, nextMaxBet, nextMaxPayout]
  );

  invalidateFeatureFlagCache(gameKey);
  return await getFeatureFlag(gameKey);
}
