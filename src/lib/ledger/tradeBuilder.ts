import { round2 } from './types';

/**
 * Shared by the trade builder screen (live preview) and ledgerService.buildTrade
 * (what gets saved), so both agree to the cent.
 */

/** Split `total` across `weights` proportionally; the last share takes the rounding remainder. */
export function allocate(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const w = weights.map((x) => Math.max(x, 0));
  const sum = w.reduce((a, b) => a + b, 0);
  let running = 0;
  return w.map((x, i) => {
    const share = i === w.length - 1 ? round2(total - running) : round2(sum > 0 ? (total * x) / sum : total / w.length);
    running = round2(running + share);
    return share;
  });
}

export interface PreviewGiven {
  /** What it cost you. */
  cost: number;
  /** What it was worth (current value, sold price, else cost). */
  value: number;
}

export interface PreviewReceived {
  /** Recorded value (cost basis): the weight its share of the trade's cost is split by. */
  basis: number;
  /** Sold price if sold, current value if held; null = held with no value set (gain unknown). */
  value: number | null;
  /** Traded on in a later trade: its gain is counted there, not here (like the Trades page). */
  rolled?: boolean;
}

export interface TradePreview {
  /** What you put in: cost of the cards you gave + cash you paid − cash you got. */
  putIn: number;
  /** Value of the received cards whose value is known. */
  gotValue: number;
  /** Received cards held with no value set: left out of the result, like the Trades page does. */
  unvalued: number;
  /** Gain on the cards with a known value, vs their share of what you put in. Positive = up. */
  result: number;
  /** result as a % of what you put in (null when you put in nothing). */
  pct: number | null;
  /** At the moment of the trade: recorded value you got vs value you gave up (+cash). */
  valueEdge: number;
}

/** Same math as tradeBook's per-trade total: each received card carries a share of putIn, split by recorded value. */
export function tradePreview(i: { given: PreviewGiven[]; received: PreviewReceived[]; cashPaid: number; cashReceived: number }): TradePreview {
  const putIn = round2(i.given.reduce((s, g) => s + g.cost, 0) + i.cashPaid - i.cashReceived);
  const shares = allocate(putIn, i.received.map((r) => r.basis));
  let result = 0;
  let gotValue = 0;
  i.received.forEach((r, k) => {
    if (r.value === null || r.rolled) return;
    gotValue += r.value;
    result += r.value - shares[k];
  });
  result = round2(result);
  const gaveValue = round2(i.given.reduce((s, g) => s + g.value, 0) + i.cashPaid - i.cashReceived);
  const recorded = round2(i.received.reduce((s, r) => s + (r.value ?? r.basis), 0));
  return {
    putIn,
    gotValue: round2(gotValue),
    unvalued: i.received.filter((r) => r.value === null && !r.rolled).length,
    result,
    pct: putIn > 0 ? Math.round((result / putIn) * 1000) / 10 : null,
    valueEdge: round2(recorded - gaveValue),
  };
}

export interface TradeVerdict {
  call: 'win' | 'fair' | 'lose';
  /** What you come out ahead (negative: behind). */
  diff: number;
  /** diff as a % of what you give up (null when you give nothing). */
  pct: number | null;
  /** The incoming side's share of everything on the table, 0 to 100, for the meter. */
  share: number;
}

/** Who wins a trade at the values given. Within 5% (or $5) counts as fair: card values aren't exact. */
export function tradeVerdict(gave: number, got: number): TradeVerdict {
  const diff = round2(got - gave);
  const close = Math.abs(diff) <= Math.max(5, Math.abs(gave) * 0.05);
  const [a, b] = [Math.max(0, gave), Math.max(0, got)];
  return {
    call: close ? 'fair' : diff > 0 ? 'win' : 'lose',
    diff,
    pct: gave > 0 ? Math.round((diff / gave) * 1000) / 10 : null,
    share: a + b > 0 ? Math.round((b / (a + b)) * 1000) / 10 : 50,
  };
}
