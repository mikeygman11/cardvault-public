import { round2 } from './types';

/**
 * Pure rules the write services apply. Kept separate so they're unit-tested
 * directly. Several fix card_pl behaviors that left realized_pl stale.
 */

export interface LotLine {
  name: string;
  quantity: number;
  /** Relative value for WEIGHTED; ignored for EVEN (quantity is the weight). */
  weight?: number;
}

/**
 * card_pl /buy_lot: split a lot's total across its lines, EVEN by quantity or
 * WEIGHTED by relative value. Every line but the last is rounded to cents; the
 * last absorbs the remainder so the parts always sum to exactly the total.
 */
export function allocateLot(total: number, lines: LotLine[], mode: 'EVEN' | 'WEIGHTED'): number[] {
  if (lines.length === 0) return [];
  const weights = lines.map((l) => (mode === 'EVEN' ? l.quantity : l.weight ?? l.quantity));
  if (weights.some((w) => !(w > 0))) throw new Error('Every lot line needs a positive quantity/weight');
  const sum = weights.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let running = 0;
  weights.forEach((w, i) => {
    if (i === weights.length - 1) {
      out.push(round2(total - running));
    } else {
      const part = round2((total * w) / sum);
      running = round2(running + part);
      out.push(part);
    }
  });
  return out;
}

/** card_pl /trade: what you got for the card you gave up. */
export function tradeProceeds(receivedValue: number, cashReceived = 0, cashPaid = 0): number {
  return round2(receivedValue + cashReceived - cashPaid);
}

export interface DisposalMoney {
  type: 'SALE' | 'TRADE';
  proceeds: number;
  costBasis: number;
  cashPaid: number | null;
  cashReceived: number | null;
}

/**
 * Apply an edit to a disposal's money fields and recompute what depends on
 * them. For a TRADE, proceeds = FMV received + cash received − cash paid, so
 * changing the cash moves proceeds by the same amount (card_pl left proceeds
 * and realized_pl stale here). An explicit `proceeds` in the patch wins.
 */
export function applyDisposalMoneyEdit(
  current: DisposalMoney,
  patch: Partial<Pick<DisposalMoney, 'proceeds' | 'costBasis' | 'cashPaid' | 'cashReceived'>>
): DisposalMoney & { realizedPl: number } {
  const next = { ...current, ...patch };
  if (current.type === 'TRADE' && patch.proceeds === undefined) {
    const fmv = current.proceeds - (current.cashReceived ?? 0) + (current.cashPaid ?? 0);
    next.proceeds = tradeProceeds(fmv, next.cashReceived ?? 0, next.cashPaid ?? 0);
  }
  next.proceeds = round2(next.proceeds);
  next.costBasis = round2(next.costBasis);
  return { ...next, realizedPl: round2(next.proceeds - next.costBasis) };
}

/** How the owner was paid for a card: all cash, all cards, or some of each. */
export type PaidHow = 'CASH' | 'TRADE' | 'BOTH';

export function paidHow(d: Pick<DisposalMoney, 'type' | 'cashReceived'>): PaidHow {
  return d.type === 'SALE' ? 'CASH' : d.cashReceived ? 'BOTH' : 'TRADE';
}

/**
 * Change how a card was paid for without changing what it went for: $500 with
 * $200 in cash is a $500 trade with $200 cash received, so $300 came in cards.
 */
export function paidHowPatch(total: number, how: PaidHow, cash?: number | null): Pick<DisposalMoney, 'type' | 'proceeds' | 'cashReceived'> & { cashPaid?: null } {
  const proceeds = round2(total);
  if (how === 'CASH') return { type: 'SALE', proceeds, cashReceived: null, cashPaid: null };
  if (how === 'TRADE') return { type: 'TRADE', proceeds, cashReceived: null };
  const got = round2(cash ?? 0);
  if (!(got > 0)) throw new Error('How much of it was cash?');
  if (got >= proceeds) throw new Error(`The cash part has to be less than $${proceeds}. If it was all cash, pick Cash.`);
  return { type: 'TRADE', proceeds, cashReceived: got };
}
