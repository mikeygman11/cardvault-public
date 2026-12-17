import { round2 } from './types';
import type { Ledger, Ymd } from './types';
import { valueKey } from './cardMarket';

/**
 * What a card will really sell for, learned from the owner's own sales.
 *
 * Card Ladder's value is the starting point, but the owner doesn't sell at
 * it. Each past sale with a Card Ladder value from BEFORE the sale teaches
 * the model how the final price lined up with that value and with what the
 * card cost. Fit on logs, with big misses (bulk deals split across cards)
 * held down. Tested month by month using only earlier sales; if it doesn't
 * beat Card Ladder alone, the app says so and shows Card Ladder's number.
 */

export interface Sample { date: Ymd; value: number; cost: number; price: number; trade: boolean }
export interface PriceModel {
  /** log(price) = a + b·log(value) + c·log(cost) */
  a: number; b: number; c: number;
  /** Two in three sales land between these, as multiples of the prediction. */
  lo: number; hi: number;
  /** Cost ÷ Card Ladder value the model has really seen; anything past it is held to the edge. */
  ratio: [number, number];
  /** In a trade, a card usually goes for this many times its cash price. */
  trade: number;
  n: number;
}
export interface PriceTest {
  n: number;
  /** Typical miss per card, as a fraction. */
  miss: number; ladderMiss: number;
  /** Every tested sale added up. */
  actual: number; predicted: number; ladder: number;
  inRange: number;
  months: { month: string; n: number; actual: number; predicted: number; ladder: number }[];
}
export interface PriceRead { model: PriceModel | null; test: PriceTest | null; useModel: boolean }
export interface Price { cash: number; lo: number; hi: number; trade: number }

const MIN = 80;
const log = Math.log;
const median = (x: number[]) => { const s = [...x].sort((a, b) => a - b); const m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const at = (x: number[], p: number) => [...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.floor(p * x.length))];

/** Sales and trades that had a Card Ladder value on an earlier day. */
export function samples(ledger: Ledger, points: { key: string; date: Ymd; value: number }[]): Sample[] {
  const history = new Map<string, { date: Ymd; value: number }[]>();
  for (const p of points) if (p.value > 0) history.set(p.key, [...(history.get(p.key) ?? []), p]);
  history.forEach((h) => h.sort((a, b) => a.date.localeCompare(b.date)));
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const out: Sample[] = [];
  for (const d of ledger.disposals) {
    const c = cards.get(d.cardId);
    if (!c || d.proceeds <= 1) continue;
    const before = (history.get(valueKey(c)) ?? []).filter((p) => p.date < d.date).pop();
    if (before) out.push({ date: d.date, value: before.value, cost: Math.max(1, d.costBasis), price: d.proceeds, trade: d.type === 'TRADE' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function solve3(m: number[][], y: number[]): number[] {
  const a = m.map((r, i) => [...r, y[i]]);
  for (let i = 0; i < 3; i++) {
    const p = [i, i + 1, i + 2].filter((r) => r < 3).reduce((x, r) => (Math.abs(a[r][i]) > Math.abs(a[x][i]) ? r : x), i);
    [a[i], a[p]] = [a[p], a[i]];
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const k = a[r][i] / a[i][i];
      for (let j = i; j < 4; j++) a[r][j] -= k * a[i][j];
    }
  }
  return a.map((r, i) => r[3] / r[i]);
}

/** A cost of $0 or $1 is a placeholder (bulk, gifts), so it says nothing: use the value. */
const costFor = (value: number, cost: number, r: [number, number]) => Math.min(value * r[1], Math.max(value * r[0], cost <= 1 ? value : cost));
const raw = (m: Pick<PriceModel, 'a' | 'b' | 'c' | 'ratio'>, value: number, cost: number) => m.a + m.b * log(value) + m.c * log(costFor(value, cost, m.ratio));

/** Robust fit, leaning on "sells for what Card Ladder says" until the sales prove otherwise. */
export function fitPrices(all: Sample[]): PriceModel | null {
  const cash = all.filter((s) => !s.trade);
  if (cash.length < MIN) return null;
  const known = cash.filter((s) => s.cost > 1).map((s) => s.cost / s.value);
  const ratio: [number, number] = known.length ? [at(known, 0.05), at(known, 0.95)] : [1, 1];
  const X = cash.map((s) => [1, log(s.value), log(costFor(s.value, s.cost, ratio))]);
  const y = cash.map((s) => log(s.price));
  const prior = [0, 1, 0];
  const ridge = [0.5, 3, 3];
  let beta = prior;
  let w = y.map(() => 1);
  for (let it = 0; it < 30; it++) {
    const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => X.reduce((s, r, k) => s + w[k] * r[i] * r[j], i === j ? ridge[i] : 0)));
    beta = solve3(m, [0, 1, 2].map((i) => X.reduce((s, r, k) => s + w[k] * r[i] * y[k], ridge[i] * prior[i])));
    w = X.map((r, k) => 0.2 / Math.max(0.08, Math.abs(y[k] - r[0] * beta[0] - r[1] * beta[1] - r[2] * beta[2])));
  }
  const fit = { a: beta[0], b: beta[1], c: beta[2], ratio };
  const off = cash.map((s) => log(s.price) - raw(fit, s.value, s.cost));
  const trades = all.filter((s) => s.trade).map((s) => log(s.price) - raw(fit, s.value, s.cost));
  return {
    ...fit, lo: Math.exp(at(off, 1 / 6)), hi: Math.exp(at(off, 5 / 6)), n: cash.length,
    trade: Math.exp((median(trades) * trades.length) / (trades.length + 20)), // few trades: lean toward the cash price
  };
}

export function predictPrice(m: PriceModel, value: number, cost: number): Price {
  const cash = Math.exp(raw(m, value, cost));
  return { cash: round2(cash), lo: round2(cash * m.lo), hi: round2(cash * m.hi), trade: round2(cash * m.trade) };
}

/** Each month predicted from earlier months only. */
export function testPrices(all: Sample[]): PriceTest | null {
  const rows: { month: string; price: number; guess: number; value: number; ok: boolean }[] = [];
  for (const month of Array.from(new Set(all.map((s) => s.date.slice(0, 7)))).sort()) {
    const m = fitPrices(all.filter((s) => s.date.slice(0, 7) < month));
    if (!m) continue;
    for (const s of all) {
      if (s.trade || s.date.slice(0, 7) !== month) continue;
      const p = predictPrice(m, s.value, s.cost);
      rows.push({ month, price: s.price, guess: p.cash, value: s.value, ok: s.price >= p.lo && s.price <= p.hi });
    }
  }
  if (rows.length < 50) return null;
  const sum = (r: typeof rows, f: (x: (typeof rows)[number]) => number) => round2(r.reduce((s, x) => s + f(x), 0));
  const line = (r: typeof rows) => ({ n: r.length, actual: sum(r, (x) => x.price), predicted: sum(r, (x) => x.guess), ladder: sum(r, (x) => x.value) });
  return {
    ...line(rows), miss: median(rows.map((x) => Math.abs(x.guess / x.price - 1))), ladderMiss: median(rows.map((x) => Math.abs(x.value / x.price - 1))),
    inRange: rows.filter((x) => x.ok).length / rows.length,
    months: Array.from(new Set(rows.map((x) => x.month))).map((month) => ({ month, ...line(rows.filter((x) => x.month === month)) })),
  };
}

export function readPrices(all: Sample[]): PriceRead {
  const model = fitPrices(all);
  const test = testPrices(all);
  return { model, test, useModel: !!model && !!test && test.miss < test.ladderMiss };
}
