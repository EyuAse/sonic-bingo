import assert from 'node:assert/strict';
import { gameEngine } from '../game/BingoGameEngine.ts';
import { generateCardFromId, checkWinningPattern } from '../game/cartelaGenerator.ts';

function runTests() {
  const nonDepositorId = 'non-depositor-test-user-000';
  const depositorId = 'verified-depositor-test-user-001';
  gameEngine.markUserAsDeposited(depositorId);

  assert.equal(gameEngine.isDepositedUser(nonDepositorId), false, 'Non-depositor must return false');
  assert.equal(gameEngine.isDepositedUser(depositorId), true, 'Depositor must return true');

  const engineAny = gameEngine as any;

  // Scenario A: 100 rounds in Room 10 — 0-deposit user vs 40 bots
  let nonDepWinsA = 0;
  for (let i = 0; i < 100; i++) {
    const mockRoom: any = {
      id: 'room-10',
      roundNumber: 1000 + i,
      targetWinnerType: 'bot',
      targetFinishBall: 20,
      tickets: new Map([
        [nonDepositorId, [{
          cartelaId: 10 + (i % 50),
          cardMatrix: generateCardFromId(10 + (i % 50)),
          userId: nonDepositorId,
          userName: 'ZeroDepositPlayer',
          betAmount: 10
        }]]
      ]),
      opponentCards: Array.from({ length: 40 }, (_, k) => ({
        cartelaId: 100 + k,
        cardMatrix: generateCardFromId(100 + k),
        botUserId: `standby_bot_${k}`,
        botName: `Bot ${k}`,
        stakeAmount: 10
      }))
    };

    const seq: number[] = engineAny.prepareBallSequence(mockRoom);
    assert.equal(seq.length, 75, 'Sequence must contain 75 balls');
    assert.ok(mockRoom.targetFinishBall >= 15 && mockRoom.targetFinishBall <= 25, 'Finish ball must be 15..25');

    const drawnA = seq.slice(-mockRoom.targetFinishBall);
    const ndCard = mockRoom.tickets.get(nonDepositorId)[0].cardMatrix;
    if (checkWinningPattern(ndCard, drawnA).isWin) {
      nonDepWinsA++;
    }
  }
  assert.equal(nonDepWinsA, 0, `Expected 0 wins for 0-deposit user vs bots, got ${nonDepWinsA}`);
  console.log('✅ Scenario A passed: 0-deposit user won 0 / 100 rounds vs bots (0%)');

  // Scenario B: 100 rounds in Room 10 — 0-deposit user + Verified Depositor vs 40 bots (targetWinnerType = 'real')
  let nonDepWinsB = 0;
  let depWinsB = 0;
  for (let i = 0; i < 100; i++) {
    const mockRoom: any = {
      id: 'room-10',
      roundNumber: 2000 + i,
      targetWinnerType: 'real',
      targetFinishBall: 20,
      tickets: new Map([
        [nonDepositorId, [{
          cartelaId: 1 + (i % 40),
          cardMatrix: generateCardFromId(1 + (i % 40)),
          userId: nonDepositorId,
          userName: 'ZeroDepositPlayer',
          betAmount: 10
        }]],
        [depositorId, [{
          cartelaId: 60 + (i % 40),
          cardMatrix: generateCardFromId(60 + (i % 40)),
          userId: depositorId,
          userName: 'DepositorPlayer',
          betAmount: 10
        }]]
      ]),
      opponentCards: Array.from({ length: 40 }, (_, k) => ({
        cartelaId: 120 + k,
        cardMatrix: generateCardFromId(120 + k),
        botUserId: `standby_bot_${k}`,
        botName: `Bot ${k}`,
        stakeAmount: 10
      }))
    };

    const seq: number[] = engineAny.prepareBallSequence(mockRoom);
    const drawnB = seq.slice(-mockRoom.targetFinishBall);
    const ndCard = mockRoom.tickets.get(nonDepositorId)[0].cardMatrix;
    const depCard = mockRoom.tickets.get(depositorId)[0].cardMatrix;

    if (checkWinningPattern(ndCard, drawnB).isWin) nonDepWinsB++;
    if (checkWinningPattern(depCard, drawnB).isWin) depWinsB++;
  }
  assert.equal(nonDepWinsB, 0, `Expected 0 wins for 0-deposit user in mixed Room 10, got ${nonDepWinsB}`);
  assert.equal(depWinsB, 100, `Expected 100/100 wins for depositor when targetWinnerType='real', got ${depWinsB}`);
  console.log('✅ Scenario B passed: Mixed Room 10 — 0-deposit user 0 / 100, Depositor 100 / 100');

  // Scenario C: 50 rounds in Room 20 (0 bots) — 0-deposit user + Verified Depositor
  let nonDepWinsC = 0;
  let depWinsC = 0;
  for (let i = 0; i < 50; i++) {
    const mockRoom: any = {
      id: 'room-20',
      roundNumber: 3000 + i,
      targetWinnerType: 'real',
      targetFinishBall: 20,
      tickets: new Map([
        [nonDepositorId, [{
          cartelaId: 5 + (i % 30),
          cardMatrix: generateCardFromId(5 + (i % 30)),
          userId: nonDepositorId,
          userName: 'ZeroDepositPlayer',
          betAmount: 20
        }]],
        [depositorId, [{
          cartelaId: 45 + (i % 30),
          cardMatrix: generateCardFromId(45 + (i % 30)),
          userId: depositorId,
          userName: 'DepositorPlayer',
          betAmount: 20
        }]]
      ]),
      opponentCards: []
    };

    const seq: number[] = engineAny.prepareBallSequence(mockRoom);
    const drawnC = seq.slice(-mockRoom.targetFinishBall);
    if (checkWinningPattern(mockRoom.tickets.get(nonDepositorId)[0].cardMatrix, drawnC).isWin) nonDepWinsC++;
    if (checkWinningPattern(mockRoom.tickets.get(depositorId)[0].cardMatrix, drawnC).isWin) depWinsC++;
  }
  assert.equal(nonDepWinsC, 0, `Expected 0 wins for 0-deposit user in mixed Room 20, got ${nonDepWinsC}`);
  assert.equal(depWinsC, 50, `Expected 50/50 wins for depositor in mixed Room 20, got ${depWinsC}`);
  console.log('✅ Scenario C passed: Mixed Room 20 — 0-deposit user 0 / 50, Depositor 50 / 50');

  process.exit(0);
}

runTests();
