import crypto from 'crypto';

export type MultiHotSymbolKey =
  | 'seven'
  | 'dollar'
  | 'bell'
  | 'melon'
  | 'grapes'
  | 'plum'
  | 'lemon'
  | 'orange'
  | 'cherry';

export interface MultiHotSymbolDef {
  key: MultiHotSymbolKey;
  name: string;
  /** Pay multiplier relative to total stake per winning line (classic 5-line split) */
  linePay: number;
  /** Relative reel stop weight (sum = 1000) */
  weight: number;
}

export const MULTI_HOT_STAKES = [
  1, 2, 4, 5, 8, 10, 20, 40, 50, 80, 100, 150, 200, 400, 500, 600, 800
] as const;

export const MULTI_HOT_MAX_PAYOUT = 50000.0;
export const MULTI_HOT_MAX_GAMBLE_STEPS = 5;

export const MULTI_HOT_SYMBOLS: Record<MultiHotSymbolKey, MultiHotSymbolDef> = {
  seven:  { key: 'seven',  name: '77',         linePay: 30, weight: 20 },
  dollar: { key: 'dollar', name: '$$',         linePay: 20, weight: 35 },
  bell:   { key: 'bell',   name: 'Bells',      linePay: 10, weight: 55 },
  melon:  { key: 'melon',  name: 'Watermelon', linePay: 8,  weight: 75 },
  grapes: { key: 'grapes', name: 'Grapes',     linePay: 8,  weight: 75 },
  plum:   { key: 'plum',   name: 'Plums',      linePay: 4,  weight: 185 },
  lemon:  { key: 'lemon',  name: 'Lemons',     linePay: 4,  weight: 185 },
  orange: { key: 'orange', name: 'Oranges',    linePay: 4,  weight: 185 },
  cherry: { key: 'cherry', name: 'Cherries',   linePay: 4,  weight: 185 }
};

export const MULTI_HOT_SYMBOL_LIST: MultiHotSymbolDef[] = Object.values(MULTI_HOT_SYMBOLS);
const TOTAL_SYMBOL_WEIGHT = MULTI_HOT_SYMBOL_LIST.reduce((acc, s) => acc + s.weight, 0);

/** Weighted 1x-5x multiplier reel (average ~1.69x, combined with 55.4% base RTP = ~93.6% total RTP) */
const MULTIPLIER_WEIGHTS: Array<{ value: 1 | 2 | 3 | 4 | 5; weight: number }> = [
  { value: 1, weight: 60 },
  { value: 2, weight: 22 },
  { value: 3, weight: 10 },
  { value: 4, weight: 5 },
  { value: 5, weight: 3 }
];
const TOTAL_MULT_WEIGHT = MULTIPLIER_WEIGHTS.reduce((acc, m) => acc + m.weight, 0);

export interface MultiHotLineDef {
  n: number;
  cells: [[number, number], [number, number], [number, number]];
}

export const MULTI_HOT_LINES: MultiHotLineDef[] = [
  { n: 2, cells: [[0, 0], [1, 0], [2, 0]] }, // Top
  { n: 1, cells: [[0, 1], [1, 1], [2, 1]] }, // Middle
  { n: 3, cells: [[0, 2], [1, 2], [2, 2]] }, // Bottom
  { n: 4, cells: [[0, 0], [1, 1], [2, 2]] }, // Diagonal TL-BR
  { n: 5, cells: [[0, 2], [1, 1], [2, 0]] }  // Diagonal BL-TR
];

export interface WinningLineResult {
  n: number;
  cells: [[number, number], [number, number], [number, number]];
  symbol: MultiHotSymbolKey;
  base: number;
  mult: number;
  amount: number;
}

export interface MultiHotSpinOutcome {
  grid: MultiHotSymbolKey[][];
  multiplier: 1 | 2 | 3 | 4 | 5;
  winningLines: WinningLineResult[];
  winAmount: number;
}

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function pickWeightedSymbol(): MultiHotSymbolKey {
  let r = crypto.randomInt(0, TOTAL_SYMBOL_WEIGHT);
  for (const sym of MULTI_HOT_SYMBOL_LIST) {
    r -= sym.weight;
    if (r < 0) return sym.key;
  }
  return 'cherry';
}

export function pickWeightedMultiplier(): 1 | 2 | 3 | 4 | 5 {
  let r = crypto.randomInt(0, TOTAL_MULT_WEIGHT);
  for (const m of MULTIPLIER_WEIGHTS) {
    r -= m.weight;
    if (r < 0) return m.value;
  }
  return 1;
}

/**
 * Generates a provably independent 3x3 reel outcome + 1x-5x multiplier using crypto.randomInt
 * and evaluates all 5 fixed paylines with strict MAX_PAYOUT cap.
 */
export function spinMultiHotOutcome(stake: number): MultiHotSpinOutcome {
  const grid: MultiHotSymbolKey[][] = [0, 1, 2].map(() => [
    pickWeightedSymbol(),
    pickWeightedSymbol(),
    pickWeightedSymbol()
  ]);
  const multiplier = pickWeightedMultiplier();

  const winningLines: WinningLineResult[] = [];
  let rawTotal = 0;

  for (const line of MULTI_HOT_LINES) {
    const a = grid[line.cells[0][0]][line.cells[0][1]];
    const b = grid[line.cells[1][0]][line.cells[1][1]];
    const c = grid[line.cells[2][0]][line.cells[2][1]];
    if (a === b && b === c) {
      const base = round2(MULTI_HOT_SYMBOLS[a].linePay * stake);
      const amount = round2(base * multiplier);
      rawTotal = round2(rawTotal + amount);
      winningLines.push({
        n: line.n,
        cells: line.cells,
        symbol: a,
        base,
        mult: multiplier,
        amount
      });
    }
  }

  const winAmount = Math.min(MULTI_HOT_MAX_PAYOUT, rawTotal);
  return { grid, multiplier, winningLines, winAmount };
}

export interface GambleCardResult {
  rank: string;
  suit: 'heart' | 'diamond' | 'club' | 'spade';
  color: 'red' | 'black';
  won: boolean;
}

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
const SUITS: Array<{ suit: GambleCardResult['suit']; color: GambleCardResult['color'] }> = [
  { suit: 'heart', color: 'red' },
  { suit: 'diamond', color: 'red' },
  { suit: 'club', color: 'black' },
  { suit: 'spade', color: 'black' }
];

/**
 * Draws a fair 50/50 Red/Black card using crypto.randomInt for the X2 Gamble feature.
 */
export function drawMultiHotGambleCard(guess: 'red' | 'black'): GambleCardResult {
  const suitObj = SUITS[crypto.randomInt(0, SUITS.length)];
  const rank = RANKS[crypto.randomInt(0, RANKS.length)];
  return {
    rank,
    suit: suitObj.suit,
    color: suitObj.color,
    won: suitObj.color === guess
  };
}
