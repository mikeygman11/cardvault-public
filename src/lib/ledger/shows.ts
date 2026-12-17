import { isPlatformVenue } from './constants';
import { round2 } from './types';
import type { Ledger, LedgerDisposal, LedgerShow, Ymd } from './types';

const addDays = (d: Ymd, n: number): Ymd => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/**
 * Card Ladder dates a sale on the day you LOGGED it, often a day or two after
 * the show, so those sales miss the show's date window. Candidates: cash
 * sales not linked to any show, dated within `days` after a show ends, not on
 * a platform (eBay etc.), not PC. Each goes to the most recent show that
 * ended before it, so back-to-back shows don't fight over a sale.
 */
export function lateShowSales(ledger: Ledger, days = 3): Map<number, LedgerDisposal[]> {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const shows = [...ledger.shows].sort((a, b) => a.endDate.localeCompare(b.endDate));
  const out = new Map<number, LedgerDisposal[]>();
  for (const d of ledger.disposals) {
    if (d.showId !== null || d.type !== 'SALE') continue;
    if (d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue)) continue;
    if (cards.get(d.cardId)?.collection === 'PC') continue;
    if (shows.some((s) => s.startDate <= d.date && d.date <= s.endDate)) continue; // on a show day, not "late"
    const owner = shows.filter((s) => s.endDate < d.date && d.date <= addDays(s.endDate, days)).pop();
    if (owner) out.set(owner.id, [...(out.get(owner.id) ?? []), d]);
  }
  return out;
}

export interface ShowMatch {
  showId: number | null;
  /** More than one show matched — the caller should flag this for the user. */
  ambiguous: boolean;
  candidates: number[];
}

/**
 * card_pl's show rule (db.py is_show_sale, bot.py show_pl): a row belongs to a
 * show if its text (venue for sales, source for purchases) names the show, or
 * its date falls in the show's window. card_pl evaluated this on every query,
 * so one row could count toward two shows; here it's resolved ONCE into an
 * explicit showId. A text match beats a date match; ties stay ambiguous and
 * take the earliest show so totals never double-count.
 */
export function matchShow(shows: LedgerShow[], date: Ymd | null, text: string | null): ShowMatch {
  const t = (text ?? '').toLowerCase();
  const byText = t ? shows.filter((s) => t.includes(s.name.toLowerCase())) : [];
  const byDate = date ? shows.filter((s) => s.startDate <= date && date <= s.endDate) : [];

  const pool = byText.length > 0 ? byText : byDate;
  const candidates = Array.from(new Set([...byText, ...byDate].map((s) => s.id)));
  if (pool.length === 0) return { showId: null, ambiguous: false, candidates };

  const sorted = [...pool].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id);
  return { showId: sorted[0].id, ambiguous: pool.length > 1, candidates };
}

export interface ShowCashFlow {
  /** Cash taken in: sales plus cash you got in trades. */
  in: number;
  /** Cash paid out: cards, cash you added to trades, and show expenses. */
  out: number;
  /** Paid by Zelle, Venmo, card and so on: real money, but not in your pocket. */
  digitalIn: number;
  digitalOut: number;
  /** Entries with no payment method. They're counted as cash. */
  assumedCash: number;
  /** Trades at the show with nothing linked: what you got may be sitting in `out` as a cash buy. */
  unlinkedTrades: number;
}

const isCash = (method: string | null) => !method?.trim() || /\bcash\b/i.test(method) && !/cash\s*app/i.test(method);

/** Money through your pocket at a show. Counts PC cards too: that cash is just as gone. */
export function showCashFlow(ledger: Ledger, showId: number): ShowCashFlow {
  const f: ShowCashFlow = { in: 0, out: 0, digitalIn: 0, digitalOut: 0, assumedCash: 0, unlinkedTrades: 0 };
  const add = (way: 'in' | 'out', method: string | null, amount: number) => {
    if (!amount) return;
    if (!method?.trim()) f.assumedCash += 1;
    if (isCash(method)) f[way] += amount;
    else f[way === 'in' ? 'digitalIn' : 'digitalOut'] += amount;
  };
  const linked = new Set(ledger.cards.map((c) => c.receivedInTradeId).filter((x) => x != null));
  const loose = new Set<number>();
  for (const d of ledger.disposals) {
    if (d.showId !== showId || d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue)) continue;
    if (d.type === 'SALE') add('in', d.paymentMethod, d.proceeds);
    else {
      add('in', d.paymentMethod, d.cashReceived ?? 0);
      add('out', d.paymentMethod, d.cashPaid ?? 0);
      if (d.tradeId == null || !linked.has(d.tradeId)) loose.add(d.tradeId ?? -d.id);
    }
  }
  for (const c of ledger.cards) if (c.showId === showId && c.acquisitionType === 'PURCHASE' && !isPlatformVenue(c.source)) add('out', c.paymentMethod, c.costBasis);
  for (const e of ledger.expenses) if (e.showId === showId) add('out', e.paymentMethod, e.amount);
  for (const k of ['in', 'out', 'digitalIn', 'digitalOut'] as const) f[k] = round2(f[k]);
  f.unlinkedTrades = loose.size;
  return f;
}

export interface MissedShow { startDate: Ymd; endDate: Ymd; sales: number; proceeds: number; bought: number; taxable: number }

/**
 * Days that look like a show you never added: plenty of in-person sales AND
 * buys with no show on them. Neighboring days are one show. Suggestions only.
 */
export function missedShows(ledger: Ledger, minSales = 15, minBuys = 5): MissedShow[] {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const onShow = (d: Ymd) => ledger.shows.some((s) => s.startDate <= d && d <= s.endDate);
  const days = new Map<Ymd, { sales: number; proceeds: number; bought: number; taxable: number }>();
  const day = (d: Ymd) => {
    const x = days.get(d) ?? { sales: 0, proceeds: 0, bought: 0, taxable: 0 };
    days.set(d, x);
    return x;
  };
  // Nothing before the first show the owner entered: earlier ones were left out on purpose.
  const first = ledger.shows.map((s) => s.startDate).sort()[0];
  if (!first) return [];
  const ok = (d: Ymd | null): d is Ymd => !!d && d > first && !onShow(d);
  for (const d of ledger.disposals) {
    if (d.showId !== null || d.type !== 'SALE' || !ok(d.date) || d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue)) continue;
    const x = day(d.date);
    x.sales += 1;
    x.proceeds += d.proceeds;
    if (cards.get(d.cardId)?.collection !== 'PC') x.taxable += d.proceeds;
  }
  for (const c of ledger.cards) if (c.showId === null && c.acquisitionType === 'PURCHASE' && ok(c.dateAcquired) && !isPlatformVenue(c.source)) day(c.dateAcquired).bought += 1;

  const out: MissedShow[] = [];
  for (const [d, x] of Array.from(days.entries()).filter(([, v]) => v.sales >= 8).sort(([a], [b]) => a.localeCompare(b))) {
    const last = out[out.length - 1];
    if (last && addDays(last.endDate, 1) === d) {
      last.endDate = d;
      for (const k of ['sales', 'proceeds', 'bought', 'taxable'] as const) last[k] += x[k];
    } else out.push({ startDate: d, endDate: d, ...x });
  }
  return out.filter((m) => m.sales >= minSales && m.bought >= minBuys)
    .map((m) => ({ ...m, proceeds: round2(m.proceeds), taxable: round2(m.taxable) })).reverse();
}
