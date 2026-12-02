/**
 * server/scripts/test_aviator_guards.ts
 * Verifies Provably Fair SHA-256 crash math, RTP bounds, flight curve monotonicity,
 * max payout cap invariants, and AviatorGameEngine privacy/idle-state guards.
 */

import assert from 'node:assert/strict';
import {
  generateServerSeed,
  sha256Hex,
  computeCrashPoint,
  multiplierAtElapsedMs,
  computeCappedPayout,
  AVIATOR_MIN_MULTIPLIER,
  AVIATOR_MAX_MULTIPLIER
} from '../game/aviatorMath.ts';
import { aviatorEngine, maskAviatorPlayerName } from '../game/AviatorGameEngine.ts';

function runTests() {
  console.log('🧪 Running Aviator Math & Guard Tests...');

  // 1. Provably Fair determinism
  const seed = generateServerSeed();
  const hash = sha256Hex(seed);
  assert.strictEqual(hash.length, 64, 'SHA-256 hash must be 64 hex chars');
  const c1 = computeCrashPoint(seed, 'sonic-aviator-public', 1);
  const c2 = computeCrashPoint(seed, 'sonic-aviator-public', 1);
  assert.strictEqual(c1, c2, 'Crash point must be deterministic for identical seeds & nonce');

  // 2. Bounds & instant-crash distribution over 10,000 samples
  let instantCrashes = 0;
  let over2x = 0;
  const N = 10000;
  for (let i = 1; i <= N; i++) {
    const cp = computeCrashPoint(seed, 'test-client', i);
    assert(cp >= AVIATOR_MIN_MULTIPLIER && cp <= AVIATOR_MAX_MULTIPLIER, `Crash point out of bounds: ${cp}`);
    if (cp === 1.0) instantCrashes++;
    if (cp >= 2.0) over2x++;
  }
  const instantRate = instantCrashes / N;
  const over2xRate = over2x / N;
  console.log(`   Sampled ${N} rounds -> 1.00x rate: ${(instantRate * 100).toFixed(2)}%, >=2.00x rate: ${(over2xRate * 100).toFixed(2)}%`);
  assert(instantRate > 0.02 && instantRate < 0.055, `Instant crash rate unexpected: ${instantRate}`);
  assert(over2xRate > 0.44 && over2xRate < 0.53, `>=2.00x rate unexpected: ${over2xRate}`);

  // 3. Flight curve monotonicity
  let prev = multiplierAtElapsedMs(0);
  assert.strictEqual(prev, 1.0, 't=0 must start at 1.00x');
  for (let ms = 100; ms <= 20000; ms += 100) {
    const m = multiplierAtElapsedMs(ms);
    assert(m >= prev, `Multiplier decreased at ${ms}ms: ${m} < ${prev}`);
    prev = m;
  }

  // 4. Max payout cap guard
  assert.strictEqual(computeCappedPayout(100, 2.5, 20000), 250);
  assert.strictEqual(computeCappedPayout(500, 50, 20000), 20000);
  assert.strictEqual(computeCappedPayout(0, 5, 20000), 0);

  // 5. Privacy masking & global broadcast payload guards (no personal myBets leak)
  assert.strictEqual(maskAviatorPlayerName('@eyob123'), 'e***3');
  assert.strictEqual(maskAviatorPlayerName('Player'), 'P***r');
  const broadcast = aviatorEngine.getStateBroadcastPayload() as any;
  assert.strictEqual(broadcast.myBets, undefined, 'Global broadcast state must never include myBets');
  const unauthedState = aviatorEngine.getPublicState(undefined);
  assert.strictEqual(unauthedState.myBets, undefined, 'Unauthenticated state must never expose myBets');

  console.log('✅ All Aviator Math & Guard Tests PASSED!');
}

runTests();
