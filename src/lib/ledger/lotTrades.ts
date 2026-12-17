import { TRADE_KEYWORDS } from './constants';
import type { Lot, LotItem } from './ownerSheets';
import { nameMatches } from './tradeFlags';
import { round2 } from './types';
import type { Ledger, LedgerCard, LedgerDisposal, Ymd } from './types';

/**
 * Both sides of the owner's trades, read from the Lots sheet.
 *
 * A deal in the sheet lists the cards that came in, and its "Paid" cell is
 * often a formula of what went out ("=680+800+200": the cost of three cards
 * traded away that day). So:
 *   came in  = cards whose name and sale price match the deal's lines, picked
 *              up around one date;
 *   went out = cards that left that day for exactly one of the "Paid" numbers,
 *              or the card the deal is named after.
 * It only proposes. Nothing here changes the ledger.
 */

export interface LotTradeOut { cardId: number; disposalId: number; cardName: string; type: 'SALE' | 'TRADE'; date: Ymd; cost: number; value: number; why: string }
export interface LotTradeIn { cardId: number; cardName: string; cost: number; line: string }
export interface LotTrade {
  /** Stays the same when the sheet is uploaded again with rows moved. */
  key: string;
  row: number;
  name: string;
  date: Ymd;
  paid: number | null;
  out: LotTradeOut[];
  in: LotTradeIn[];
  /** Lines in the deal with no card in the app. */
  missing: string[];
  /** "Paid" numbers that aren't one of the cards: usually cash, or a card that isn't in the app. */
  other: number[];
  /** The evidence adds up, so it can be paired without checking each one. */
  sure: boolean;
  /** Pairing it would turn a cash sale into a trade, which takes it off sales tax. */
  changesSales: boolean;
}

export const lotKey = (l: Pick<Lot, 'name' | 'paid'>) => `${l.name}${l.paid === null ? '' : ` ($${l.paid})`}`;
/** The note a paired trade carries, so the same deal isn't offered twice. */
export const lotNote = (key: string) => `Lots sheet: ${key}`;

const DAY = 86_400_000;
const daysApart = (a: Ymd, b: Ymd) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const eq = (a: number, b: number) => Math.abs(a - b) < 0.01;

const FILLER = new Set(['lot', 'trade', 'for', 'and', 'the', 'of', 'part', 'deal', 'psa', 'rc', 'possibly', 'case', 'hits', 'high', 'low', 'lower', 'end', 'massive', 'big']);
/** Every word of the deal's name fits this card: "Shohei X Fractor Trade" → the X-Fractor. */
function namedAfter(deal: string, card: LedgerCard): boolean {
  const name = deal.toLowerCase().replace(/\bdt\b/g, 'downtown').replace(/\but\b/g, 'uptown');
  const words = name.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !FILLER.has(w));
  if (!words.length || !nameMatches(name, card)) return false;
  const full = `${card.subject ?? ''} ${card.cardName}`.toLowerCase();
  return words.every((w) => full.includes(w) || nameMatches(w, card));
}

function linesFor(item: LotItem, ledger: Ledger, gone: Map<number, LedgerDisposal>): LedgerCard[] {
  // Price first: comparing names is the slow part.
  return ledger.cards.filter((c) => {
    if (!c.dateAcquired) return false;
    const d = gone.get(c.id);
    const fits = item.amount ? !!d && Math.abs(d.proceeds - item.amount) <= Math.max(1, item.amount * 0.03) : item.status === 'open' ? !d || d.proceeds < 1 : true;
    return fits && nameMatches(item.name, c);
  });
}

export function lotTrades(ledger: Ledger, lots: Lot[], dismissed: Set<string> = new Set()): LotTrade[] {
  const gone = new Map(ledger.disposals.map((d) => [d.cardId, d]));
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const usedIn = new Set(ledger.cards.filter((c) => c.receivedInTradeId != null).map((c) => c.id));
  const tradesWithCards = new Set(ledger.cards.map((c) => c.receivedInTradeId));
  const usedOut = new Set(ledger.disposals.filter((d) => d.tradeId != null && tradesWithCards.has(d.tradeId)).map((d) => d.cardId));
  const paired = new Set((ledger.trades ?? []).map((t) => t.notes));

  const found: { score: number; t: LotTrade }[] = [];
  for (const lot of lots) {
    const key = lotKey(lot);
    if (dismissed.has(key) || paired.has(lotNote(key)) || !lot.items.length) continue;
    const lines = lot.items.map((item) => ({ item, hits: linesFor(item, ledger, gone) }));

    // The pickup date most lines agree on. A line with a matching price says more than a bare name.
    const votes = new Map<Ymd, number>();
    for (const l of lines) {
      for (const day of Array.from(new Set(l.hits.map((c) => c.dateAcquired!)))) votes.set(day, (votes.get(day) ?? 0) + (l.item.amount ? 1 : 0.25));
    }
    const days = Array.from(votes).filter(([, v]) => v >= 1).sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0])).slice(0, 3);

    let best: { score: number; t: LotTrade } | null = null;
    for (const [day] of days) {
      const deal = readDeal(day);
      if (deal && (!best || deal.score > best.score)) best = deal;
    }
    if (best) found.push(best);

    function readDeal(day: Ymd): { score: number; t: LotTrade } | null {
      const taken = new Set<number>();
      const cameIn: LotTradeIn[] = [];
      const missing: string[] = [];
      for (const { item, hits } of lines) {
        const close = hits
          .filter((c) => !taken.has(c.id) && !usedIn.has(c.id) && Math.abs(daysApart(day, c.dateAcquired!)) <= (item.amount ? 2 : 0))
          .sort((a, b) => Math.abs(daysApart(day, a.dateAcquired!)) - Math.abs(daysApart(day, b.dateAcquired!)) || a.id - b.id)[0];
        if (!close) { missing.push(item.name); continue; }
        taken.add(close.id);
        cameIn.push({ cardId: close.id, cardName: close.cardName, cost: close.costBasis, line: item.name });
      }
      if (!cameIn.length) return null;

      const paid = lot.paid ?? 0;
      const tradeDeal = TRADE_KEYWORDS.test(lot.name);
      const off = (d: LedgerDisposal) => Math.abs(daysApart(day, d.date));
      const near = ledger.disposals.filter((d) => !taken.has(d.cardId) && !usedOut.has(d.cardId) && daysApart(day, d.date) >= -6 && daysApart(day, d.date) <= 1);
      const namesakes = new Set(near
        .filter((d) => (d.type === 'TRADE' || (tradeDeal && off(d) <= 3)) && d.proceeds >= paid * 0.3 && namedAfter(lot.name, cards.get(d.cardId)!))
        .map((d) => d.id));
      const order = [...near].sort((a, b) =>
        Number(namesakes.has(b.id)) - Number(namesakes.has(a.id)) || Number(b.type === 'TRADE') - Number(a.type === 'TRADE') || off(a) - off(b) || a.id - b.id);

      const terms = lot.costTerms.length ? [...lot.costTerms] : lot.paid ? [lot.paid] : [];
      const out: LotTradeOut[] = [];
      let exact = 0;
      let named = false;
      let sameDay = true;
      const isOut = (d: LedgerDisposal) => out.some((o) => o.cardId === d.cardId);
      const add = (d: LedgerDisposal, why: string) => {
        if (namesakes.has(d.id)) named = true;
        else if (off(d) > 0) sameDay = false;
        out.push({
          cardId: d.cardId, disposalId: d.id, cardName: cards.get(d.cardId)!.cardName, type: d.type, date: d.date, cost: d.costBasis,
          value: round2(d.proceeds - (d.cashReceived ?? 0) + (d.cashPaid ?? 0)), why,
        });
      };

      // 1. Cards that left for exactly one of the "Paid" numbers: the deal's namesake first, then trades, then the same day.
      for (const t of [...terms]) {
        if (t < 20) continue;
        const d = order.find((x) => (off(x) <= 1 || namesakes.has(x.id)) && !isOut(x) && (eq(x.costBasis, t) || eq(x.proceeds, t)));
        if (!d) continue;
        terms.splice(terms.indexOf(t), 1);
        exact += t;
        add(d, `${eq(d.costBasis, t) ? 'Cost you' : 'Went for'} $${t}, a number in your "Paid" cell`);
      }
      const covered = paid ? exact / paid : 0;
      // 2. The card the deal is named after, when the numbers don't already explain it.
      if (!named && covered < 0.9) {
        const d = order.find((x) => namesakes.has(x.id) && !isOut(x));
        if (d) {
          add(d, 'The deal is named after it');
          const k = terms.findIndex((t) => Math.abs(t - d.proceeds) <= t * 0.2 || Math.abs(t - d.costBasis) <= t * 0.2);
          if (k >= 0) terms.splice(k, 1);
        }
      }
      if (!out.length) return null;

      const gave = out.reduce((s, o) => s + o.value, 0);
      const got = cameIn.reduce((s, c) => s + c.cost, 0);
      const balanced = Math.abs(gave - got) <= Math.max(5, gave * 0.03);
      const share = cameIn.length / lot.items.length;
      // A price with cents, like $12.34, doesn't match by chance.
      const uneven = out.some((o) => o.cost % 1 !== 0 && lot.paid === o.cost);
      const sure = sameDay && cameIn.length >= 2 && share >= 0.5
        && ((out.length >= 2 && covered >= 0.7) || (named && (covered >= 0.7 || balanced || tradeDeal)) || uneven);
      const score = covered * 2 + (named ? 1 : 0) + (balanced ? 1 : 0) + share + (sure ? 2 : 0);
      if (score < 1.2 || (!sure && !named && share < 0.4)) return null;
      return {
        score,
        t: {
          key, row: lot.row, name: lot.name, date: out[0].date, paid: lot.paid, out, in: cameIn, missing,
          other: named && !lot.costTerms.length ? [] : terms, sure, changesSales: out.some((o) => o.type === 'SALE'),
        },
      };
    }
  }

  // A card leaves once and arrives once: the better-supported deal keeps it.
  const outIds = new Set<number>();
  const inIds = new Set<number>();
  const result: LotTrade[] = [];
  for (const { t } of found.sort((a, b) => b.score - a.score)) {
    const out = t.out.filter((o) => !outIds.has(o.cardId));
    const cameIn = t.in.filter((c) => !inIds.has(c.cardId));
    if (!out.length || !cameIn.length) continue;
    out.forEach((o) => outIds.add(o.cardId));
    cameIn.forEach((c) => inIds.add(c.cardId));
    result.push({ ...t, out, in: cameIn, sure: t.sure && out.length === t.out.length && cameIn.length === t.in.length, changesSales: out.some((o) => o.type === 'SALE') });
  }
  const worth = (t: LotTrade) => t.out.reduce((s, o) => s + o.value, 0);
  return result.sort((a, b) => Number(b.sure) - Number(a.sure) || worth(b) - worth(a));
}
