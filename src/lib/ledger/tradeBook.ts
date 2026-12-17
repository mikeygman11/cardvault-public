import { filterDisposals, type LedgerFilter } from './metrics';
import { round2 } from './types';
import type { Ledger, LedgerCard, LedgerDisposal } from './types';

/**
 * Trades, two ways.
 *
 * TAX VIEW (the rest of the app, card_pl's rules): a trade is realized when
 * it happens, at the value of what you received. Received cards start at that
 * value as their cost.
 *
 * CASH VIEW (this file): a trade realizes nothing by itself. What it cost you
 * (cost of the cards you gave up + cash you paid − cash you received) is
 * carried into the cards you received, split by their value. Gain is
 * realized only when those cards are SOLD; cards you still hold are
 * unrealized. Chains work: a received card traded on carries its cost into
 * the next trade.
 *
 * A trade with no linked received cards can't carry its cost anywhere, so it
 * is treated the tax way until you link them. When each trade's received
 * cards are recorded at the trade's value, both views give the same total
 * gain and only the realized/unrealized split differs; trades where those
 * values disagree are flagged (TradeSummary.valueMismatch).
 */

export interface TradeParts {
  given: LedgerDisposal[];
  received: LedgerCard[];
}

export function tradeParts(ledger: Ledger): Map<number, TradeParts> {
  const parts = new Map<number, TradeParts>();
  for (const t of ledger.trades ?? []) parts.set(t.id, { given: [], received: [] });
  for (const d of ledger.disposals) if (d.tradeId != null && parts.has(d.tradeId)) parts.get(d.tradeId)!.given.push(d);
  for (const c of ledger.cards) if (c.receivedInTradeId != null && parts.has(c.receivedInTradeId)) parts.get(c.receivedInTradeId)!.received.push(c);
  for (const p of Array.from(parts.values())) p.received.sort((a, b) => a.id - b.id);
  return parts;
}

/** Cash-view cost of every card, as a function with memo. */
export function economicCosts(ledger: Ledger) {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const disposalByCard = new Map(ledger.disposals.map((d) => [d.cardId, d]));
  const parts = tradeParts(ledger);
  const memo = new Map<number, number>();
  const visiting = new Set<number>();

  const tradeNetCost = (tradeId: number): number => {
    const p = parts.get(tradeId)!;
    return round2(p.given.reduce((s, d) => s + cost(d.cardId) + (d.cashPaid ?? 0) - (d.cashReceived ?? 0), 0));
  };

  function cost(cardId: number): number {
    const hit = memo.get(cardId);
    if (hit !== undefined) return hit;
    const card = cards.get(cardId);
    if (!card) return 0;
    const p = card.receivedInTradeId != null ? parts.get(card.receivedInTradeId) : undefined;
    if (!p || p.given.length === 0 || visiting.has(cardId)) {
      memo.set(cardId, card.costBasis);
      return card.costBasis;
    }
    visiting.add(cardId);
    // Split the trade's net cost across what was received, by value; the last
    // card takes the rounding remainder so the parts sum exactly.
    const net = tradeNetCost(card.receivedInTradeId!);
    const weights = p.received.map((r) => Math.max(r.costBasis, 0));
    const total = weights.reduce((a, b) => a + b, 0);
    let running = 0;
    p.received.forEach((r, i) => {
      const share = i === p.received.length - 1 ? round2(net - running) : round2(total > 0 ? (net * weights[i]) / total : net / p.received.length);
      running = round2(running + share);
      memo.set(r.id, share);
    });
    visiting.delete(cardId);
    return memo.get(cardId)!;
  }

  /** True when this TRADE disposal's gain is deferred into linked received cards. */
  const deferred = (d: LedgerDisposal) => d.type === 'TRADE' && d.tradeId != null && (parts.get(d.tradeId)?.received.length ?? 0) > 0;

  return { cost, deferred, parts, disposalByCard, cards };
}

export interface CashView {
  realized: number;
  unrealized: number;
  /** Trade gain the tax view realized but the cash view still carries in held/linked cards. */
  deferredTradeGain: number;
  /** Trades with no received cards linked yet (counted the tax way). */
  unlinkedTrades: number;
}

/**
 * Realized vs unrealized, cash view. `realized` covers disposals in the filter;
 * `unrealized` is current holdings (cards with a value) vs their cash-view cost.
 */
export function cashView(ledger: Ledger, f: LedgerFilter = {}): CashView {
  const e = economicCosts(ledger);
  let realized = 0;
  let deferredTradeGain = 0;
  for (const d of filterDisposals(ledger, f)) {
    if (e.deferred(d)) {
      deferredTradeGain += d.realizedPl;
      continue;
    }
    realized += d.proceeds - e.cost(d.cardId);
  }
  let unrealized = 0;
  for (const c of ledger.cards) {
    if (c.status !== 'HOLDING' || c.currentValue === null || (f.collection && c.collection !== f.collection)) continue;
    unrealized += c.currentValue - e.cost(c.id);
  }
  const unlinkedTrades = Array.from(e.parts.values()).filter((p) => p.given.length > 0 && p.received.length === 0).length;
  return { realized: round2(realized), unrealized: round2(unrealized), deferredTradeGain: round2(deferredTradeGain), unlinkedTrades };
}

export interface ReceivedOutcome {
  id: number;
  cardName: string;
  status: LedgerCard['status'];
  /** Cash-view cost: this card's share of the trade. Selling above it is a gain. */
  cost: number;
  /** Recorded value (cost basis): the weight its share of the trade is split by. */
  basis: number;
  /** What it brought in: sale price, value at the next trade, or current value (held). */
  value: number | null;
  gain: number | null;
  soldOn: string | null;
  /** When traded on: the next trade it went into. */
  rolledIntoTradeId: number | null;
}

export interface TradeSummary {
  id: number;
  date: string;
  counterparty: string | null;
  notes: string | null;
  given: { disposalId: number; cardId: number; cardName: string; cost: number; tradeValue: number; cashPaid: number; cashReceived: number }[];
  received: ReceivedOutcome[];
  /** What the trade cost you: cost of what you gave + cash paid − cash received. */
  putIn: number;
  /** Sold received cards: sale price − their share of the cost. */
  realized: number;
  /** Held received cards: current value − their share of the cost. */
  unrealized: number;
  /**
   * Received cards traded on: value at that trade − their share. Shown for
   * information only: the card's COST moves into the next trade, and its gain
   * is counted there (once), when money finally comes in. Not part of total.
   */
  carried: number;
  /** realized + unrealized. Gains on a chain of trades are counted once, in the trade where the card is sold or still held. */
  total: number;
  /** Gain the tax view already booked on this trade (at received value). */
  taxViewGain: number;
  leftToSell: ReceivedOutcome[];
  status: 'unlinked' | 'open' | 'closed';
  /** Held received cards with no current value: their gain is unknown. */
  unvalued: number;
  /**
   * Recorded value of the received cards minus the trade's recorded received
   * value. Non-zero means the two disagree (e.g. Card Ladder valued a card
   * differently): the tax view's total then differs from the cash view by
   * this much, and the cash view is the one that matches real money.
   */
  valueMismatch: number;
}

export function tradeBook(ledger: Ledger, opts: { year?: string } = {}): TradeSummary[] {
  const e = economicCosts(ledger);
  const out: TradeSummary[] = [];
  for (const t of ledger.trades ?? []) {
    if (opts.year && !t.date.startsWith(opts.year)) continue;
    const p = e.parts.get(t.id)!;
    const given = p.given.map((d) => ({
      disposalId: d.id,
      cardId: d.cardId,
      cardName: e.cards.get(d.cardId)?.cardName ?? '',
      cost: round2(e.cost(d.cardId)),
      tradeValue: round2(d.proceeds - (d.cashReceived ?? 0) + (d.cashPaid ?? 0)),
      cashPaid: d.cashPaid ?? 0,
      cashReceived: d.cashReceived ?? 0,
    }));
    const putIn = round2(given.reduce((s, g) => s + g.cost + g.cashPaid - g.cashReceived, 0));

    const received: ReceivedOutcome[] = p.received.map((c) => {
      const cost = round2(e.cost(c.id));
      const d = e.disposalByCard.get(c.id);
      let value: number | null = null;
      let rolled: number | null = null;
      if (c.status === 'HOLDING') value = c.currentValue;
      else if (d) {
        value = d.proceeds;
        if (d.type === 'TRADE' && d.tradeId != null) rolled = d.tradeId;
      }
      return {
        id: c.id, cardName: c.cardName, status: c.status, cost, basis: c.costBasis, value,
        gain: value === null ? null : round2(value - cost), soldOn: d?.date ?? null, rolledIntoTradeId: rolled,
      };
    });

    let realized = 0, unrealized = 0, carried = 0, unvalued = 0;
    for (const r of received) {
      if (r.gain === null) { if (r.status === 'HOLDING') unvalued++; continue; }
      if (r.status === 'HOLDING') unrealized += r.gain;
      else if (r.rolledIntoTradeId !== null) carried += r.gain;
      else realized += r.gain;
    }
    // Unlinked: nothing to carry the cost into, so it's counted the tax way.
    if (received.length === 0) realized = given.reduce((s, g) => s + (g.tradeValue + g.cashReceived - g.cashPaid) - g.cost, 0);

    const leftToSell = received.filter((r) => r.status === 'HOLDING');
    out.push({
      id: t.id, date: t.date, counterparty: t.counterparty, notes: t.notes, given, received, putIn,
      realized: round2(realized), unrealized: round2(unrealized), carried: round2(carried),
      total: round2(realized + unrealized),
      taxViewGain: round2(p.given.reduce((s, d) => s + d.realizedPl, 0)),
      leftToSell,
      status: received.length === 0 ? 'unlinked' : leftToSell.length > 0 ? 'open' : 'closed',
      unvalued,
      valueMismatch: received.length === 0 ? 0 : round2(p.received.reduce((s, c) => s + c.costBasis, 0) - given.reduce((s, g) => s + g.tradeValue, 0)),
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

/**
 * Cards that might be what you received in a trade: acquired the same day,
 * not linked to any trade, not given up in a trade. `suggested` = an exact
 * value match (one card, or two adding up) to the value still unaccounted for.
 */
export function receivedCandidates(ledger: Ledger, tradeId: number) {
  const t = (ledger.trades ?? []).find((x) => x.id === tradeId);
  if (!t) return { candidates: [] as LedgerCard[], suggested: [] as number[], remaining: 0 };
  const parts = tradeParts(ledger);
  const p = parts.get(tradeId)!;
  const givenIds = new Set(ledger.disposals.filter((d) => d.type === 'TRADE').map((d) => d.cardId));
  const fmv = p.given.reduce((s, d) => s + d.proceeds - (d.cashReceived ?? 0) + (d.cashPaid ?? 0), 0);
  const remaining = round2(fmv - p.received.reduce((s, c) => s + c.costBasis, 0));
  const candidates = ledger.cards.filter(
    (c) => c.dateAcquired === t.date && c.receivedInTradeId == null && !givenIds.has(c.id)
  );
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  let suggested: number[] = [];
  if (remaining > 0) {
    const one = candidates.find((c) => near(c.costBasis, remaining));
    if (one) suggested = [one.id];
    else {
      outer: for (let i = 0; i < candidates.length; i++) {
        for (let j = i + 1; j < candidates.length; j++) {
          if (near(candidates[i].costBasis + candidates[j].costBasis, remaining)) { suggested = [candidates[i].id, candidates[j].id]; break outer; }
        }
      }
    }
  }
  return { candidates, suggested, remaining };
}

export interface BackToEven {
  /** Cash brought in so far: sale prices of cards you got. */
  recovered: number;
  /** Cost that moved on with cards you traded away again (now that trade's to earn back). */
  carriedOut: number;
  /** Still needed from the cards you hold to be back to even (≤ 0: already there; anything more is profit). */
  need: number;
  /** What the cards you still hold are worth now (those with a value set). */
  heldWorth: number;
  held: number;
  /** Held cards with no value set (not in heldWorth). */
  unvalued: number;
}

/** For one trade: how far you are from getting back what you put in. */
export function backToEven(t: TradeSummary): BackToEven {
  const sold = t.received.filter((r) => r.status !== 'HOLDING' && r.rolledIntoTradeId === null);
  const rolled = t.received.filter((r) => r.rolledIntoTradeId !== null);
  const held = t.received.filter((r) => r.status === 'HOLDING');
  const recovered = round2(sold.reduce((s, r) => s + (r.value ?? 0), 0));
  const carriedOut = round2(rolled.reduce((s, r) => s + r.cost, 0));
  return {
    recovered,
    carriedOut,
    need: round2(t.putIn - recovered - carriedOut),
    heldWorth: round2(held.reduce((s, r) => s + (r.value ?? 0), 0)),
    held: held.length,
    unvalued: held.filter((r) => r.value === null).length,
  };
}

export interface PairOption { id: number; cardName: string; costBasis: number; exact: boolean }

/**
 * For every trade still missing cards: the likeliest ones you got, best first.
 * Same-day cards that aren't in any trade, ones worth exactly what's missing
 * at the top, then the closest in value.
 */
export function pairOptions(ledger: Ledger, max = 8): Record<number, PairOption[]> {
  const givenIds = new Set(ledger.disposals.filter((d) => d.type === 'TRADE').map((d) => d.cardId));
  const byDay = new Map<string, LedgerCard[]>();
  for (const c of ledger.cards) {
    if (!c.dateAcquired || c.receivedInTradeId != null || givenIds.has(c.id)) continue;
    const day = byDay.get(c.dateAcquired);
    if (day) day.push(c); else byDay.set(c.dateAcquired, [c]);
  }
  const parts = tradeParts(ledger);
  const out: Record<number, PairOption[]> = {};
  for (const t of ledger.trades ?? []) {
    const p = parts.get(t.id)!;
    const missing = round2(p.given.reduce((s, d) => s + d.proceeds - (d.cashReceived ?? 0) + (d.cashPaid ?? 0), 0) - p.received.reduce((s, c) => s + c.costBasis, 0));
    if (p.received.length && missing < 1) continue;
    const off = (c: LedgerCard) => Math.abs(c.costBasis - missing);
    const list = [...(byDay.get(t.date) ?? [])].sort((a, b) => off(a) - off(b) || a.id - b.id).slice(0, max);
    if (list.length) out[t.id] = list.map((c) => ({ id: c.id, cardName: c.cardName, costBasis: c.costBasis, exact: off(c) < 0.005 }));
  }
  return out;
}
