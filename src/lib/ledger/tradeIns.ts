import { round2 } from './types';
import type { Ledger, LedgerCard, Ymd } from './types';

/**
 * Card Ladder records a card you RECEIVED in a trade as an ordinary purchase
 * (its trade value as the investment), so imported trades inflate "cash
 * purchases" and net cash tied up. This pairs each trade-out with the same-day
 * "purchases" that look like what you received.
 *
 * Confident match: one same-day purchase at exactly the trade's FMV, or two
 * whose costs add up to it exactly. Everything else is left for the user to
 * tick on the Trades page.
 */

export interface TradeInCandidate {
  id: number;
  cardName: string;
  costBasis: number;
  collection: LedgerCard['collection'];
  status: LedgerCard['status'];
}

export interface TradeReview {
  disposalId: number;
  date: Ymd;
  givenCardId: number;
  givenCardName: string;
  /** What you received, in value: proceeds − cash received + cash paid. */
  fmv: number;
  cashPaid: number;
  cashReceived: number;
  counterparty: string | null;
  /** Same-day cards already marked as received in a trade. */
  receivedTotal: number;
  received: TradeInCandidate[];
  /** Same-day cards still counted as cash purchases. */
  candidates: TradeInCandidate[];
  /** Candidate ids a confident match would mark as trade-ins. */
  suggested: number[];
  resolved: boolean;
}

const cand = (c: LedgerCard): TradeInCandidate => ({ id: c.id, cardName: c.cardName, costBasis: c.costBasis, collection: c.collection, status: c.status });
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

export function reviewTrades(ledger: Ledger, opts: { year?: string } = {}): TradeReview[] {
  const byId = new Map(ledger.cards.map((c) => [c.id, c]));
  const sameDay = new Map<Ymd, LedgerCard[]>();
  for (const c of ledger.cards) {
    if (!c.dateAcquired) continue;
    sameDay.set(c.dateAcquired, [...(sameDay.get(c.dateAcquired) ?? []), c]);
  }

  const trades = ledger.disposals
    .filter((d) => d.type === 'TRADE' && (!opts.year || d.date.startsWith(opts.year)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  // Each card can belong to one trade only. Several trades can fall on one day,
  // so a trade first claims ITS OWN already-marked trade-ins (by value), and
  // only then gets suggestions from that day's remaining purchases.
  const claimed = new Set<number>();
  const match = (pool: LedgerCard[], target: number): number[] | null => {
    const one = pool.find((c) => near(c.costBasis, target));
    if (one) return [one.id];
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        if (near(pool[i].costBasis + pool[j].costBasis, target)) return [pool[i].id, pool[j].id];
      }
    }
    return null;
  };

  // Cards you gave up in any trade aren't suggested as received (conservative:
  // a card can be received and re-traded the same day, but that's rare).
  const givenAway = new Set(ledger.disposals.filter((d) => d.type === 'TRADE').map((d) => d.cardId));

  const out: TradeReview[] = [];
  for (const t of trades) {
    const fmv = round2(t.proceeds - (t.cashReceived ?? 0) + (t.cashPaid ?? 0));
    const day = (sameDay.get(t.date) ?? []).filter((c) => !givenAway.has(c.id) && !claimed.has(c.id));
    const tradeInPool = day.filter((c) => c.acquisitionType === 'TRADE_IN');
    const purchasePool = day.filter((c) => c.acquisitionType === 'PURCHASE');

    const own = fmv > 0 ? match(tradeInPool, fmv) : null;
    own?.forEach((id) => claimed.add(id));
    const received = own ? tradeInPool.filter((c) => own.includes(c.id)) : [];
    const receivedTotal = round2(received.reduce((s, c) => s + c.costBasis, 0));
    const resolved = !!own;

    const suggested = !resolved && fmv > 0 ? match(purchasePool, fmv) ?? [] : [];
    suggested.forEach((id) => claimed.add(id));
    const pool = purchasePool;

    out.push({
      disposalId: t.id,
      date: t.date,
      givenCardId: t.cardId,
      givenCardName: byId.get(t.cardId)?.cardName ?? '',
      fmv,
      cashPaid: t.cashPaid ?? 0,
      cashReceived: t.cashReceived ?? 0,
      counterparty: t.counterparty,
      receivedTotal,
      received: received.map(cand),
      candidates: pool.map(cand),
      suggested,
      resolved,
    });
  }
  return out;
}
