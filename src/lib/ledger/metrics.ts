import { isPlatformVenue as isPlatform } from './constants';
import { round2 } from './types';
import type { Collection, Ledger, LedgerCard, LedgerDisposal, LedgerExpense, Ymd } from './types';

/**
 * P&L / spend / holdings metrics, ported from card_pl (bot.py /pl,
 * /pl_by_month, /breakdown, /net_spend, /show_pl, /show_summary and
 * excel_export.py). Pure functions over a Ledger.
 *
 * Filters: `year` ('2026') and `collection`. card_pl had no collection filter
 * except in show/tax math, so with no collection given these match card_pl.
 * Expenses are business costs: they're excluded when collection === 'PC'.
 */

export interface LedgerFilter {
  year?: string;
  collection?: Collection;
}

export interface Totals {
  n: number;
  proceeds: number;
  basis: number;
  pl: number;
}

const emptyTotals = (): Totals => ({ n: 0, proceeds: 0, basis: 0, pl: 0 });

function addTo(t: Totals, d: LedgerDisposal) {
  t.n += 1;
  t.proceeds += d.proceeds;
  t.basis += d.costBasis;
  t.pl += d.realizedPl;
}

const roundTotals = (t: Totals): Totals => ({ n: t.n, proceeds: round2(t.proceeds), basis: round2(t.basis), pl: round2(t.pl) });

export function cardIndex(ledger: Ledger): Map<number, LedgerCard> {
  return new Map(ledger.cards.map((c) => [c.id, c]));
}

const inYear = (date: Ymd | null, year?: string) => !year || (date ?? '').startsWith(year);

export function filterDisposals(ledger: Ledger, f: LedgerFilter, cards = cardIndex(ledger)): LedgerDisposal[] {
  return ledger.disposals.filter(
    (d) => inYear(d.date, f.year) && (!f.collection || cards.get(d.cardId)?.collection === f.collection)
  );
}

function filterExpenses(ledger: Ledger, f: LedgerFilter): LedgerExpense[] {
  if (f.collection === 'PC') return [];
  return ledger.expenses.filter((e) => inYear(e.date, f.year));
}

function filterPurchases(ledger: Ledger, f: LedgerFilter): LedgerCard[] {
  return ledger.cards.filter(
    (c) =>
      c.acquisitionType === 'PURCHASE' &&
      inYear(c.dateAcquired, f.year) &&
      (!f.collection || c.collection === f.collection)
  );
}

export interface HoldingsSummary {
  n: number;
  basis: number;
  /** Sum of current values that are set (card_pl's SUM(current_value) skips NULLs). */
  value: number;
  valuedCount: number;
  /** Unrealized gain over cards that HAVE a current value. */
  unrealized: number;
  /** Cost basis of holdings with no current value — not reflected in `value`. */
  unvaluedBasis: number;
}

export function holdings(ledger: Ledger, collection?: Collection): HoldingsSummary {
  const s = { n: 0, basis: 0, value: 0, valuedCount: 0, unrealized: 0, unvaluedBasis: 0 };
  for (const c of ledger.cards) {
    if (c.status !== 'HOLDING' || (collection && c.collection !== collection)) continue;
    s.n += 1;
    s.basis += c.costBasis;
    if (c.currentValue === null) {
      s.unvaluedBasis += c.costBasis;
    } else {
      s.valuedCount += 1;
      s.value += c.currentValue;
      s.unrealized += c.currentValue - c.costBasis;
    }
  }
  return {
    n: s.n,
    basis: round2(s.basis),
    value: round2(s.value),
    valuedCount: s.valuedCount,
    unrealized: round2(s.unrealized),
    unvaluedBasis: round2(s.unvaluedBasis),
  };
}

export interface PlSummary {
  sales: Totals;
  trades: Totals;
  realizedPl: number;
  purchases: { n: number; basis: number };
  expenses: number;
  netAfterExpenses: number;
  holdings: HoldingsSummary;
}

/** bot.py /pl. Holdings are current (not year-filtered), as in card_pl. */
export function plSummary(ledger: Ledger, f: LedgerFilter = {}): PlSummary {
  const sales = emptyTotals();
  const trades = emptyTotals();
  for (const d of filterDisposals(ledger, f)) addTo(d.type === 'SALE' ? sales : trades, d);

  const purchases = filterPurchases(ledger, f);
  const expenses = round2(filterExpenses(ledger, f).reduce((s, e) => s + e.amount, 0));
  const realizedPl = round2(sales.pl + trades.pl);

  return {
    sales: roundTotals(sales),
    trades: roundTotals(trades),
    realizedPl,
    purchases: { n: purchases.length, basis: round2(purchases.reduce((s, c) => s + c.costBasis, 0)) },
    expenses,
    netAfterExpenses: round2(realizedPl - expenses),
    holdings: holdings(ledger, f.collection),
  };
}

export interface MonthRow extends Totals {
  month: string; // YYYY-MM
  cashProceeds: number; // sale proceeds only (trade FMV isn't cash)
}

/** bot.py /pl_by_month year table. */
export function plByMonth(ledger: Ledger, f: LedgerFilter): MonthRow[] {
  const map = new Map<string, Totals & { cashProceeds: number }>();
  for (const d of filterDisposals(ledger, f)) {
    const m = d.date.slice(0, 7);
    const t = map.get(m) ?? { ...emptyTotals(), cashProceeds: 0 };
    addTo(t, d);
    if (d.type === 'SALE') t.cashProceeds += d.proceeds;
    map.set(m, t);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, t]) => ({ month, ...roundTotals(t), cashProceeds: round2(t.cashProceeds) }));
}

export interface MonthDetail {
  month: string;
  sales: Totals;
  trades: Totals;
  purchases: { n: number; basis: number };
  expenses: number;
  realizedPl: number;
  /** card_pl's definition: all proceeds (incl. trade FMV) − purchases − expenses. */
  netCash: number;
}

/** bot.py /pl_by_month with a month: one month in full detail. */
export function monthDetail(ledger: Ledger, month: string, collection?: Collection): MonthDetail {
  const f = { year: month, collection }; // startsWith('YYYY-MM') works for the month too
  const s = plSummary(ledger, f);
  return {
    month,
    sales: s.sales,
    trades: s.trades,
    purchases: s.purchases,
    expenses: s.expenses,
    realizedPl: s.realizedPl,
    netCash: round2(s.sales.proceeds + s.trades.proceeds - s.purchases.basis - s.expenses),
  };
}

export type GroupBy = 'month' | 'show' | 'venue' | 'category' | 'paymentMethod' | 'collection' | 'type';

export interface GroupRow extends Totals {
  key: string;
}

/** bot.py /breakdown (+ excel By Month/By Show/By Category/By Payment Method sheets). */
export function breakdown(ledger: Ledger, groupBy: GroupBy, f: LedgerFilter = {}): GroupRow[] {
  const cards = cardIndex(ledger);
  const showNames = new Map(ledger.shows.map((s) => [s.id, s.name]));
  const keyOf = (d: LedgerDisposal): string => {
    const card = cards.get(d.cardId);
    switch (groupBy) {
      case 'month':
        return d.date.slice(0, 7);
      case 'show':
        return (d.showId !== null && showNames.get(d.showId)) || '(not at a show)';
      case 'venue':
        return d.venue ?? '(unspecified)';
      case 'category':
        return card?.category ?? '(unspecified)';
      case 'paymentMethod':
        return d.paymentMethod ?? '(unspecified)';
      case 'collection':
        return card?.collection ?? 'BUSINESS';
      case 'type':
        return d.type === 'SALE' ? 'Cash sale' : 'Trade';
    }
  };
  const map = new Map<string, Totals>();
  for (const d of filterDisposals(ledger, f, cards)) {
    const k = keyOf(d);
    const t = map.get(k) ?? emptyTotals();
    addTo(t, d);
    map.set(k, t);
  }
  const rows = Array.from(map.entries()).map(([key, t]) => ({ key, ...roundTotals(t) }));
  return groupBy === 'month' ? rows.sort((a, b) => a.key.localeCompare(b.key)) : rows.sort((a, b) => b.pl - a.pl);
}

export interface NetSpend {
  purchases: number;
  expenses: number;
  cashSales: number;
  tradeCashReceived: number;
  tradeCashPaid: number;
  net: number;
}

/**
 * bot.py /net_spend: real cash tied up. Trade-derived basis is excluded since
 * no cash moved. Year filter applies to date_acquired for purchases and to the
 * row date for everything else, as in card_pl.
 */
export function netSpend(ledger: Ledger, f: LedgerFilter = {}): NetSpend {
  const purchases = filterPurchases(ledger, f).reduce((s, c) => s + c.costBasis, 0);
  const expenses = filterExpenses(ledger, f).reduce((s, e) => s + e.amount, 0);
  let cashSales = 0;
  let rec = 0;
  let paid = 0;
  for (const d of filterDisposals(ledger, f)) {
    if (d.type === 'SALE') cashSales += d.proceeds;
    else {
      rec += d.cashReceived ?? 0;
      paid += d.cashPaid ?? 0;
    }
  }
  return {
    purchases: round2(purchases),
    expenses: round2(expenses),
    cashSales: round2(cashSales),
    tradeCashReceived: round2(rec),
    tradeCashPaid: round2(paid),
    net: round2(purchases + expenses - cashSales - rec + paid),
  };
}

/**
 * Cards that came in trades but are logged as bought: value that looks like
 * cash spent and wasn't. What you got back in trades, less what is already
 * marked as a trade-in.
 */
export function tradesLoggedAsBuys(ledger: Ledger, f: LedgerFilter = {}) {
  const trades = filterDisposals(ledger, f).filter((d) => d.type === 'TRADE');
  const value = trades.reduce((s, d) => s + d.proceeds - (d.cashReceived ?? 0) + (d.cashPaid ?? 0), 0);
  const markedIn = ledger.cards.filter((c) => c.acquisitionType === 'TRADE_IN' && inYear(c.dateAcquired, f.year) && (!f.collection || c.collection === f.collection)).reduce((s, c) => s + c.costBasis, 0);
  return { count: trades.length, value: round2(value), markedIn: round2(markedIn), loggedAsBuys: round2(Math.max(0, value - markedIn)) };
}

/** charts.py cumulative_pl_chart — one point per day. */
export function cumulativePl(ledger: Ledger, f: LedgerFilter = {}): { date: Ymd; pl: number; cumulative: number }[] {
  const byDay = new Map<Ymd, number>();
  for (const d of filterDisposals(ledger, f)) byDay.set(d.date, (byDay.get(d.date) ?? 0) + d.realizedPl);
  let run = 0;
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, pl]) => {
      run += pl;
      return { date, pl: round2(pl), cumulative: round2(run) };
    });
}

export function holdingsByCategory(ledger: Ledger, collection?: Collection) {
  const map = new Map<string, { n: number; basis: number; value: number }>();
  for (const c of ledger.cards) {
    if (c.status !== 'HOLDING' || (collection && c.collection !== collection)) continue;
    const k = c.category ?? '(unspecified)';
    const t = map.get(k) ?? { n: 0, basis: 0, value: 0 };
    t.n += 1;
    t.basis += c.costBasis;
    t.value += c.currentValue ?? 0;
    map.set(k, t);
  }
  return Array.from(map.entries())
    .map(([category, t]) => ({ category, n: t.n, basis: round2(t.basis), value: round2(t.value) }))
    .sort((a, b) => b.basis - a.basis);
}

export interface ShowPl {
  showId: number;
  name: string;
  sales: Totals;
  trades: Totals;
  /** Sales on eBay/Whatnot/etc. during the show — included in `sales`, shown for context. */
  platformSales: number;
  purchases: { n: number; basis: number };
  expenses: number;
  realizedPl: number;
  /** card_pl /show_pl: cash sale proceeds − purchase cost. */
  netCash: number;
  /** Personal-collection cards at the show: never in the numbers above. */
  pc: { sales: Totals; trades: Totals; bought: number; boughtBasis: number };
}

/** bot.py /show_pl. PC cards are excluded (they're not show inventory), as in card_pl. */
export function showPl(ledger: Ledger, showId: number): ShowPl | null {
  const show = ledger.shows.find((s) => s.id === showId);
  if (!show) return null;
  const cards = cardIndex(ledger);
  const sales = emptyTotals();
  const trades = emptyTotals();
  let platformSales = 0;
  const pcSales = emptyTotals();
  const pcTrades = emptyTotals();
  for (const d of ledger.disposals) {
    if (d.showId !== showId) continue;
    if (cards.get(d.cardId)?.collection === 'PC') {
      addTo(d.type === 'SALE' ? pcSales : pcTrades, d);
      continue;
    }
    addTo(d.type === 'SALE' ? sales : trades, d);
    if (d.type === 'SALE' && (d.taxRemittedBy === 'PLATFORM' || isPlatform(d.venue))) platformSales += 1;
  }
  const bought = ledger.cards.filter((c) => c.showId === showId && c.acquisitionType === 'PURCHASE' && c.collection !== 'PC');
  const pcBought = ledger.cards.filter((c) => c.showId === showId && c.acquisitionType === 'PURCHASE' && c.collection === 'PC');
  const purchaseBasis = bought.reduce((s, c) => s + c.costBasis, 0);
  const expenses = ledger.expenses.filter((e) => e.showId === showId).reduce((s, e) => s + e.amount, 0);
  return {
    showId,
    name: show.name,
    sales: roundTotals(sales),
    trades: roundTotals(trades),
    platformSales,
    purchases: { n: bought.length, basis: round2(purchaseBasis) },
    expenses: round2(expenses),
    realizedPl: round2(sales.pl + trades.pl),
    netCash: round2(sales.proceeds - purchaseBasis),
    pc: {
      sales: roundTotals(pcSales),
      trades: roundTotals(pcTrades),
      bought: pcBought.length,
      boughtBasis: round2(pcBought.reduce((s, c) => s + c.costBasis, 0)),
    },
  };
}

export interface ShowTally {
  bought: { n: number; total: number };
  sold: { n: number; proceeds: number; pl: number; salesTax: number };
  net: number;
  byPaymentMethod: { method: string; in: number; out: number }[];
}

/**
 * bot.py /show_summary — the live running tally while you're at a show.
 * Rows belong to the show if they're assigned to it, or (for rows logged
 * without a show) their source/venue text mentions `text`, on/after `since`.
 */
export function showTally(ledger: Ledger, opts: { showId?: number; text?: string; since: Ymd }): ShowTally {
  const t = opts.text?.toLowerCase();
  const matches = (showId: number | null, txt: string | null, date: Ymd | null) =>
    (date ?? '') >= opts.since &&
    ((opts.showId !== undefined && showId === opts.showId) || (!!t && (txt ?? '').toLowerCase().includes(t)));

  const pm = new Map<string, { in: number; out: number }>();
  const bump = (m: string | null, k: 'in' | 'out', v: number) => {
    const key = m ?? '(unspecified)';
    const e = pm.get(key) ?? { in: 0, out: 0 };
    e[k] += v;
    pm.set(key, e);
  };

  const bought = { n: 0, total: 0 };
  for (const c of ledger.cards) {
    if (!matches(c.showId, c.source, c.dateAcquired)) continue;
    bought.n += 1;
    bought.total += c.costBasis;
    bump(c.paymentMethod, 'out', c.costBasis);
  }
  const sold = { n: 0, proceeds: 0, pl: 0, salesTax: 0 };
  for (const d of ledger.disposals) {
    if (!matches(d.showId, d.venue, d.date)) continue;
    sold.n += 1;
    sold.proceeds += d.proceeds;
    sold.pl += d.realizedPl;
    sold.salesTax += d.salesTax ?? 0;
    bump(d.paymentMethod, 'in', d.proceeds);
  }
  return {
    bought: { n: bought.n, total: round2(bought.total) },
    sold: { n: sold.n, proceeds: round2(sold.proceeds), pl: round2(sold.pl), salesTax: round2(sold.salesTax) },
    net: round2(sold.proceeds - bought.total),
    byPaymentMethod: Array.from(pm.entries()).map(([method, v]) => ({ method, in: round2(v.in), out: round2(v.out) })),
  };
}
