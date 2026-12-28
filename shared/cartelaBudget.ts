export interface CartelaBudgetCheck {
  allowed: boolean;
  desiredCount: number;
  requiredAmount: number;
  availableAmount: number;
  maxAffordableCards: number;
}

/**
 * Validates cartela selection against available balance (balance + bonus) using exact integer cents (santim).
 * Enforces hard cap of 4 cards per player and blocks selecting beyond affordable balance.
 */
export function checkCartelaBudget(
  desiredCardCount: number,
  betAmount: number,
  availableBalance: number
): CartelaBudgetCheck {
  const safeCount = Math.max(0, Math.floor(desiredCardCount));
  const stakeCents = Math.max(0, Math.round((Number(betAmount) || 0) * 100));
  const availableCents = Math.max(0, Math.round((Number(availableBalance) || 0) * 100));
  const requiredCents = safeCount * stakeCents;
  const maxAffordableCards = stakeCents > 0 ? Math.min(4, Math.floor(availableCents / stakeCents)) : 4;

  return {
    allowed: stakeCents === 0 ? safeCount <= 4 : safeCount <= 4 && requiredCents <= availableCents,
    desiredCount: safeCount,
    requiredAmount: requiredCents / 100,
    availableAmount: availableCents / 100,
    maxAffordableCards,
  };
}
