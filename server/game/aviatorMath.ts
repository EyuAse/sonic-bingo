/**
 * server/game/aviatorMath.ts
 * Provably Fair SHA-256 crash point generator & flight curve math for Aviator.
 */

import crypto from 'crypto';

export const AVIATOR_DEFAULT_HOUSE_EDGE = 0.035; // 3.5% house edge (96.5% RTP)
export const AVIATOR_MAX_MULTIPLIER = 1000.0;
export const AVIATOR_MIN_MULTIPLIER = 1.0;

export function generateServerSeed(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Computes a deterministic Provably Fair crash point from (serverSeed, clientSeed, nonce).
 * - House edge defaults to 3.5% (96.5% theoretical RTP).
 * - Clamped to [1.00, 1000.00].
 */
export function computeCrashPoint(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  houseEdge: number = AVIATOR_DEFAULT_HOUSE_EDGE
): number {
  const hmac = crypto
    .createHmac('sha256', serverSeed)
    .update(`${clientSeed}:${nonce}`)
    .digest('hex');

  // 52-bit uniform integer from first 13 hex chars
  const int52 = parseInt(hmac.slice(0, 13), 16);
  const max52 = Math.pow(2, 52);
  const u = int52 / max52; // [0, 1)

  // Instant crash probability equal to houseEdge (e.g., 3.5% at 1.00x)
  if (u < houseEdge) {
    return AVIATOR_MIN_MULTIPLIER;
  }

  // Standard inverse-CDF crash formula scaled to preserve houseEdge
  const raw = (1 - houseEdge) / (1 - u);
  const floored = Math.floor(raw * 100) / 100;
  return Math.min(AVIATOR_MAX_MULTIPLIER, Math.max(AVIATOR_MIN_MULTIPLIER, Number(floored.toFixed(2))));
}

/**
 * Flight multiplier curve:
 * mult(t) = exp(0.108 * t_sec) + 0.06 * t_sec
 */
export function multiplierAtElapsedMs(elapsedMs: number): number {
  if (elapsedMs <= 0) return 1.0;
  const sec = elapsedMs / 1000;
  const raw = Math.exp(0.108 * sec) + 0.06 * sec;
  return Math.max(1.0, Number(raw.toFixed(2)));
}

/**
 * Clamps payout to maxPayoutPerBet so a single high-multiplier hit cannot exceed risk limits.
 */
export function computeCappedPayout(
  betAmount: number,
  multiplier: number,
  maxPayoutPerBet: number = 20000
): number {
  const raw = Number((betAmount * multiplier).toFixed(2));
  return Math.min(maxPayoutPerBet, Math.max(0, raw));
}
