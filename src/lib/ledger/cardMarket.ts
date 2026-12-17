import { round2 } from './types';

/**
 * "Match today's market to the past, then use what worked", for cards.
 *
 * History is the owner's own Card Ladder exports: what each card was worth on
 * each export date. Between two exports every card has a change. Each model
 * predicts the next change, and past periods that looked like now decide which
 * model to trust. "No change" is always in the running: when nothing beats it,
 * the app says so instead of inventing a forecast.
 */

export interface ValuePoint { key: string; cardName: string; subject: string | null; category: string | null; date: string; value: number }

export const MODELS = {
  flat: 'No change',
  market: 'Whole market keeps moving',
  momentum: 'Risers keep rising',
  reversal: 'Big movers swing back',
  player: "Follow the player's other cards",
  category: 'Follow the sport',
} as const;
export type ModelKey = keyof typeof MODELS;
const KEYS = Object.keys(MODELS) as ModelKey[];

export interface Move { key: string; cardName: string; subject: string; category: string; from: number; to: number; change: number }
export interface Regime { trend: number; breadth: number; spread: number; label: string }
export interface Period { from: string; to: string; moves: Move[]; regime: Regime }

const CAP = Math.log(2); // one mispriced comp shouldn't dominate
const MIN_PERIODS = 4;
const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const norm = (s: string | null) => (s ?? '').trim().toLowerCase();

/** Group exports into snapshots at least `minDays` apart (PC and Business files often land a day apart). */
export function snapshots(points: ValuePoint[], minDays = 5): { date: string; values: Map<string, ValuePoint> }[] {
  const days = Array.from(new Set(points.map((p) => p.date))).sort();
  const groups: string[][] = [];
  for (const d of days) {
    const g = groups[groups.length - 1];
    if (g && dayNo(d) - dayNo(g[0]) < minDays) g.push(d);
    else groups.push([d]);
  }
  const where = new Map(groups.flatMap((g, i) => g.map((d) => [d, i] as const)));
  const out = groups.map((g) => ({ date: g[g.length - 1], values: new Map<string, ValuePoint>() }));
  for (const p of [...points].sort((a, b) => a.date.localeCompare(b.date))) if (p.value > 0) out[where.get(p.date)!].values.set(p.key, p);
  return out;
}

function regimeOf(changes: number[]): Regime {
  const trend = median(changes);
  const moved = changes.filter((c) => Math.abs(c) > 0.001);
  const breadth = moved.length ? moved.filter((c) => c > 0).length / moved.length : 0.5;
  const spread = median(changes.map((c) => Math.abs(c - trend)));
  const way = trend > 0.005 && breadth > 0.5 ? 'Rising' : trend < -0.005 && breadth < 0.5 ? 'Falling' : 'Flat';
  return { trend, breadth, spread, label: `${way}, ${spread > 0.08 ? 'choppy' : 'calm'}` };
}

export function periods(points: ValuePoint[]): Period[] {
  const s = snapshots(points);
  const out: Period[] = [];
  for (let i = 1; i < s.length; i++) {
    const moves: Move[] = [];
    s[i].values.forEach((b, key) => {
      const a = s[i - 1].values.get(key);
      if (!a) return;
      const change = Math.max(-CAP, Math.min(CAP, Math.log(b.value / a.value)));
      moves.push({ key, cardName: b.cardName, subject: norm(b.subject), category: norm(b.category), from: a.value, to: b.value, change });
    });
    if (moves.length >= 20) out.push({ from: s[i - 1].date, to: s[i].date, moves, regime: regimeOf(moves.map((m) => m.change)) });
  }
  return out;
}

type Target = { key: string; subject: string; category: string };

/** Each model's guess at a card's next change, from the period just ended. */
export function predictor(prev: Period): (c: Target) => Record<ModelKey, number> {
  const own = new Map(prev.moves.map((m) => [m.key, m.change]));
  const group = (f: (m: Move) => string) => {
    const g = new Map<string, { sum: number; n: number }>();
    for (const m of prev.moves) {
      const k = f(m);
      if (!k) continue;
      const x = g.get(k) ?? { sum: 0, n: 0 };
      x.sum += m.change;
      x.n++;
      g.set(k, x);
    }
    return g;
  };
  const players = group((m) => m.subject);
  const cats = group((m) => m.category);
  const all = mean(prev.moves.map((m) => m.change));
  return (c) => {
    const o = own.get(c.key);
    const p = players.get(c.subject);
    const g = cats.get(c.category);
    // The player's OTHER cards only, pulled toward zero when there are few.
    const sum = (p?.sum ?? 0) - (p && o !== undefined ? o : 0);
    const n = (p?.n ?? 0) - (p && o !== undefined ? 1 : 0);
    return {
      flat: 0,
      market: all * 0.5,
      momentum: (o ?? 0) * 0.3,
      reversal: -(o ?? 0) * 0.3,
      player: sum / (n + 3),
      category: g ? (0.5 * g.sum) / (g.n + 5) : 0,
    };
  };
}

export interface ModelScore {
  model: ModelKey;
  label: string;
  /** Average miss, as a fraction of price. */
  miss: number;
  /** Miss avoided vs "no change", over every period. Positive is better. */
  gain: number;
  /** The same, weighted toward periods that looked like now. */
  similarGain: number;
  /** How often it called the direction right (null: it made too few calls). */
  direction: number | null;
  periodsWon: number;
}
export interface GroupMove { name: string; cards: number; change: number }
export interface MarketRead {
  ready: boolean;
  reason: string | null;
  periods: number;
  tests: number;
  from: string | null;
  to: string | null;
  regime: Regime | null;
  similar: { from: string; to: string; label: string; weight: number }[];
  scores: ModelScore[];
  choice: ModelKey;
  /** The routed choice replayed with only what was known at each step, vs "no change". */
  replay: { tested: number; gain: number; won: number };
  players: GroupMove[];
  categories: GroupMove[];
}

const similarity = (a: Regime, b: Regime) =>
  Math.exp(-(((a.trend - b.trend) / 0.04) ** 2 + ((a.breadth - b.breadth) / 0.25) ** 2 + ((a.spread - b.spread) / 0.05) ** 2) / 3);

interface Test { prev: Period; miss: Record<ModelKey, number>; dir: Record<ModelKey, number | null> }

function testModels(prev: Period, next: Period): Test {
  const f = predictor(prev);
  const seen = new Set(prev.moves.map((m) => m.key));
  const rows = next.moves.filter((m) => seen.has(m.key)).map((m) => ({ m, p: f(m) }));
  const miss = {} as Record<ModelKey, number>;
  const dir = {} as Record<ModelKey, number | null>;
  for (const k of KEYS) {
    miss[k] = mean(rows.map((r) => Math.abs(r.m.change - r.p[k])));
    const calls = rows.filter((r) => Math.abs(r.p[k]) > 0.005 && Math.abs(r.m.change) > 0.001);
    dir[k] = calls.length >= 10 ? calls.filter((r) => Math.sign(r.p[k]) === Math.sign(r.m.change)).length / calls.length : null;
  }
  return { prev, miss, dir };
}

/** Best model over past tests, weighted toward similar markets. It must beat "no change" by 1% to be picked. */
function route(tests: Test[], now: Regime) {
  const weights = tests.map((t) => 0.25 + 0.75 * similarity(t.prev.regime, now)); // no evidence is ignored entirely
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const gains = {} as Record<ModelKey, number>;
  for (const k of KEYS) gains[k] = tests.reduce((s, t, i) => s + weights[i] * (t.miss.flat - t.miss[k]), 0) / total;
  const best = KEYS.reduce<ModelKey>((a, b) => (gains[b] > gains[a] ? b : a), 'flat');
  const base = mean(tests.map((t) => t.miss.flat)) || 1;
  return { choice: gains[best] / base > 0.01 ? best : ('flat' as ModelKey), gains, weights };
}

/** Median change per group over the given periods (each card's changes added up first). */
function groups(ps: Period[], f: (m: Move) => string, min: number): GroupMove[] {
  const g = new Map<string, Map<string, number>>();
  for (const p of ps) {
    for (const m of p.moves) {
      const k = f(m);
      if (!k) continue;
      const x = g.get(k) ?? new Map<string, number>();
      x.set(m.key, (x.get(m.key) ?? 0) + m.change);
      g.set(k, x);
    }
  }
  return Array.from(g.entries())
    .map(([name, cards]) => ({ name, cards: cards.size, change: Math.exp(median(Array.from(cards.values()))) - 1 }))
    .filter((x) => x.cards >= min)
    .sort((a, b) => b.change - a.change);
}

export function readMarket(points: ValuePoint[]): MarketRead {
  const ps = periods(points);
  const tests = ps.slice(1).map((p, i) => testModels(ps[i], p));
  const last = ps[ps.length - 1];
  const base = {
    periods: ps.length, tests: tests.length, from: ps[0]?.from ?? null, to: last?.to ?? null, regime: last?.regime ?? null,
    players: groups(ps.slice(-3), (m) => m.subject, 3), categories: groups(ps.slice(-3), (m) => m.category, 8),
  };
  if (!last || tests.length < MIN_PERIODS) {
    return {
      ready: false,
      reason: `Testing the models needs ${MIN_PERIODS + 2} Card Ladder exports at least 5 days apart. You have ${ps.length ? ps.length + 1 : 0} so far.`,
      ...base, similar: [], scores: [], choice: 'flat', replay: { tested: 0, gain: 0, won: 0 },
    };
  }

  const replay = { tested: 0, gain: 0, won: 0 };
  for (let i = 3; i < tests.length; i++) {
    const g = tests[i].miss.flat - tests[i].miss[route(tests.slice(0, i), tests[i].prev.regime).choice];
    replay.gain += g;
    replay.tested++;
    if (g > 0) replay.won++;
  }
  if (replay.tested) replay.gain /= replay.tested;

  const r = route(tests, last.regime);
  const scores = KEYS.map((k) => {
    const dirs = tests.map((t) => t.dir[k]).filter((x): x is number => x !== null);
    return {
      model: k, label: MODELS[k], miss: mean(tests.map((t) => t.miss[k])), gain: mean(tests.map((t) => t.miss.flat - t.miss[k])),
      similarGain: r.gains[k], direction: dirs.length ? mean(dirs) : null, periodsWon: tests.filter((t) => t.miss[k] < t.miss.flat).length,
    };
  }).sort((a, b) => b.similarGain - a.similarGain);
  const similar = tests
    .map((t, i) => ({ from: t.prev.from, to: t.prev.to, label: t.prev.regime.label, weight: round2(r.weights[i]) }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3);
  return { ready: true, reason: null, ...base, similar, scores, choice: r.choice, replay };
}

/** Expected change until the next export, by the chosen model. Empty when that is "no change". */
export function forecast(points: ValuePoint[], read: MarketRead): Map<string, number> {
  const ps = periods(points);
  const last = ps[ps.length - 1];
  const out = new Map<string, number>();
  if (!last || !read.ready || read.choice === 'flat') return out;
  const f = predictor(last);
  for (const m of last.moves) out.set(m.key, Math.exp(f(m)[read.choice]) - 1);
  return out;
}

export const valueKey = (c: { gradedCert: string | null; cardName: string; dateAcquired: string | null }) =>
  c.gradedCert?.trim() ? c.gradedCert.trim() : `${c.cardName.trim().toLowerCase()}|${c.dateAcquired ?? ''}`;
