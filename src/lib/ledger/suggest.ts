import type { GroupMove, MarketRead } from './cardMarket';
import { valueKey } from './cardMarket';
import { round2 } from './types';
import type { Ledger, LedgerCard } from './types';

/**
 * What to sell and what to look for, from the owner's own results plus recent
 * Card Ladder values. Every suggestion carries its reasons as plain facts.
 */

const dayNo = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const norm = (s: string | null) => (s ?? '').trim().toLowerCase();
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const pct = (x: number) => `${x >= 0 ? 'up' : 'down'} ${Math.abs(x * 100).toFixed(0)}%`;
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

export interface PlayerRecord { name: string; sold: number; profit: number; medianRoi: number; medianDays: number | null; won: number }

/** How each player's cards have actually done for the owner: cash sales only, at $20+ cost. */
export function playerRecords(ledger: Ledger, minSold = 3): PlayerRecord[] {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const g = new Map<string, { pl: number[]; roi: number[]; days: number[] }>();
  for (const d of ledger.disposals) {
    const c = cards.get(d.cardId);
    const name = norm(c?.subject ?? null);
    if (!c || !name || d.type !== 'SALE' || c.collection !== 'BUSINESS' || d.costBasis < 20) continue;
    const x = g.get(name) ?? { pl: [], roi: [], days: [] };
    x.pl.push(d.realizedPl);
    x.roi.push(d.realizedPl / d.costBasis);
    if (c.dateAcquired && d.date >= c.dateAcquired) x.days.push(dayNo(d.date) - dayNo(c.dateAcquired));
    g.set(name, x);
  }
  return Array.from(g.entries())
    .filter(([, x]) => x.pl.length >= minSold)
    .map(([name, x]) => ({
      name, sold: x.pl.length, profit: round2(x.pl.reduce((a, b) => a + b, 0)), medianRoi: median(x.roi),
      medianDays: x.days.length ? median(x.days) : null, won: x.pl.filter((p) => p > 0).length,
    }))
    .sort((a, b) => b.profit - a.profit);
}

export interface SellIdea {
  cardId: number;
  cardName: string;
  cost: number;
  value: number;
  gain: number;
  daysHeld: number | null;
  action: 'Take the profit' | 'Cut it loose' | 'Free up cash';
  reasons: string[];
  score: number;
}

export interface SuggestInput {
  ledger: Ledger;
  today: string;
  market: MarketRead;
  forecast?: Map<string, number>;
  snoozed?: Set<number>;
}

/** Business cards worth selling now. Never suggests PC cards. */
export function sellIdeas({ ledger, today, market, forecast, snoozed }: SuggestInput): SellIdea[] {
  const trend = new Map<string, GroupMove>(market.players.map((p) => [p.name, p]));
  const records = new Map(playerRecords(ledger).map((r) => [r.name, r]));
  const allDays = ledger.disposals.flatMap((d) => {
    const c = ledger.cards.find((x) => x.id === d.cardId);
    return c?.dateAcquired && c.collection === 'BUSINESS' && d.date >= c.dateAcquired ? [dayNo(d.date) - dayNo(c.dateAcquired)] : [];
  });
  const usual = Math.max(30, median(allDays));

  const out: SellIdea[] = [];
  for (const c of ledger.cards) {
    if (c.status !== 'HOLDING' || c.collection !== 'BUSINESS' || c.currentValue === null || c.currentValue < 25 || snoozed?.has(c.id)) continue;
    const gain = round2(c.currentValue - c.costBasis);
    const roi = c.costBasis > 0 ? gain / c.costBasis : 0;
    const days = c.dateAcquired ? Math.max(0, dayNo(today) - dayNo(c.dateAcquired)) : null;
    const t = trend.get(norm(c.subject));
    const r = records.get(norm(c.subject));
    const f = forecast?.get(valueKey(c)) ?? 0;
    const falling = !!t && t.change < -0.04;
    const stale = days !== null && days > usual * 2 && days > 60;

    const reasons: string[] = [];
    if (c.costBasis > 0 && Math.abs(gain) >= 5) reasons.push(`Worth ${usd(c.currentValue)}, cost ${usd(c.costBasis)}`);
    if (t && Math.abs(t.change) > 0.04) reasons.push(`${title(t.name)} cards are ${pct(t.change)} lately (${t.cards} cards)`);
    if (stale) reasons.push(`Held ${Math.round(days!)} days; yours usually move in ${Math.round(median(allDays))}`);
    if (r && r.medianRoi > 0.05) reasons.push(`You've sold ${r.sold} of theirs, ${r.won} at a profit`);
    if (Math.abs(f) > 0.02) reasons.push(`${market.scores[0]?.label ?? 'Model'}: expects ${pct(f)}`);

    let action: SellIdea['action'] | null = null;
    if (roi >= 0.2 && gain >= 20 && (falling || stale || f < -0.02 || roi >= 0.4)) action = 'Take the profit';
    else if (roi <= -0.1 && gain <= -10 && (falling || f < -0.02)) action = 'Cut it loose';
    else if (stale && c.currentValue >= 100) action = 'Free up cash';
    if (!action) continue;
    // Dollars at stake first: the profit to lock in, or the cash to free, nudged by the trend.
    const score = (action === 'Take the profit' ? gain : c.currentValue * 0.15) * (1 + (falling ? 0.5 : 0) + (stale ? 0.25 : 0));
    out.push({ cardId: c.id, cardName: c.cardName, cost: c.costBasis, value: c.currentValue, gain, daysHeld: days === null ? null : Math.round(days), action, reasons, score: round2(score) });
  }
  return out.sort((a, b) => b.score - a.score);
}

export const title = (s: string) => s.replace(/(^|[\s.'-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

export interface PlayerIdea { name: string; record: PlayerRecord; trend: GroupMove | null; reasons: string[]; score: number }

export interface Outlook { name: string; count: number; change: number; group: 'player' | 'type' }

/** Distinct Business cards only. Estimate the median change until the next export. */
export function outlooks(ledger: Ledger, predictions: Map<string, number>): Outlook[] {
  const groups = new Map<string, Map<string, number>>();
  for (const c of ledger.cards) {
    if (c.collection !== 'BUSINESS' || c.quantity !== 1) continue;
    const key = valueKey(c);
    const move = predictions.get(key);
    if (move === undefined || !Number.isFinite(move)) continue;
    const type = c.category ? norm(c.category) + (c.gradedCert || gradeOf(c.condition) ? ' graded' : ' raw') : '';
    for (const [group, name] of [['player', norm(c.subject)], ['type', type]]) {
      if (!name) continue;
      const id = group + '|' + name;
      if (!groups.has(id)) groups.set(id, new Map());
      groups.get(id)!.set(key, move);
    }
  }
  return Array.from(groups, ([id, values]): Outlook => ({
    group: id.startsWith('player|') ? 'player' : 'type', name: id.slice(id.indexOf('|') + 1),
    count: values.size, change: median([...values.values()]),
  })).filter(g => g.count >= (g.group === 'player' ? 3 : 5)).sort((a, b) => b.change - a.change);
}

/** Players whose cards have reliably made the owner money and aren't dropping. */
export function playerIdeas(ledger: Ledger, market: MarketRead, n = 10, outlook: Outlook[] = []): PlayerIdea[] {
  const trend = new Map(market.players.map((p) => [p.name, p]));
  return playerRecords(ledger)
    .map((r) => {
      const t = trend.get(r.name) ?? null;
      const rate = (r.won + 2) / (r.sold + 4); // pulls small samples toward a coin flip
      const reasons = [
        `${r.won} of ${r.sold} sold at a profit, ${usd(r.profit)} in total`,
        `Typical return ${(r.medianRoi * 100).toFixed(0)}%${r.medianDays !== null ? ` in ${Math.round(r.medianDays)} days` : ''}`,
      ];
      if (t) reasons.push(`Values ${Math.abs(t.change) < 0.005 ? 'flat' : pct(t.change)} lately (${t.cards} of your cards)`);
      const expected = outlook.find(g => g.group === 'player' && g.name === r.name);
      if (expected) reasons.push('Next export estimate ' + pct(expected.change) + ' across ' + expected.count + ' cards');
      const weight = 1 + Math.min(0.25, Math.max(-0.25, expected?.change ?? 0));
      return { name: r.name, record: r, trend: t, reasons, score: weight * rate * Math.max(0, r.medianRoi) * Math.min(1, Math.sqrt(r.sold / 10)) };
    })
    .filter((x) => x.record.won / x.record.sold >= 0.6 && x.record.medianRoi >= 0.05 && x.record.profit > 0 && !(x.trend && x.trend.change < -0.05))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

// ── eBay matching ──

export interface Comp { key: string; cardName: string; subject: string | null; year: string | null; setName: string | null; number: string | null; variation: string | null; condition: string | null; value: number; valueDate: string }
export interface Listing { externalId: string | null; title: string; price: number; url: string | null; imageUrl: string | null; isAuction: boolean; sellerFeedbackPct: number | null; sellerFeedbackScore: number | null }

const BAD = /\b(reprint|rp|custom|digital|facsimile|proxy|aceo|novelty|you pick|u pick|pick your|choose|complete your set|lot of|\d+ card lot|lot|case break|break|replica|read description|read|see description|damaged|poor|pr|fair|filler|creased?|creases|trimmed|altered|miscut|marked)\b/i;
const PARALLEL = ['refractor', 'silver', 'gold', 'orange', 'red', 'blue', 'green', 'purple', 'pink', 'black', 'aqua', 'sapphire', 'wave', 'shimmer', 'mojo', 'holo', 'cracked', 'ice', 'velocity', 'disco', 'scope', 'tiger', 'zebra', 'cosmic', 'lava', 'speckle', 'xfractor', 'x-fractor', 'superfractor', 'atomic', 'negative', 'sepia', 'prism', 'kaboom', 'downtown', 'auto', 'autograph', 'patch', 'relic', 'jersey', 'die-cut', 'logofractor', 'raywave', 'snakeskin', 'yellow', 'bronze', 'teal', 'neon', 'variation', 'image variation', 'ssp', 'short print'];
const SET_NOISE = new Set(['the', 'and', 'baseball', 'football', 'basketball', 'hockey', 'soccer', 'cards', 'card']);
const words = (s: string) => ` ${s.toLowerCase().replace(/autographs?|autographed|\bau\b/g, 'auto').replace(/[^a-z0-9/.\s-]/g, ' ').replace(/\s+/g, ' ')} `;

/** "PSA 10" / "BGS 9.5" from a condition; null when raw. */
export function gradeOf(s: string | null): { company: string; grade: string } | null {
  const m = (s ?? '').match(/\b(PSA|BGS|SGC|CGC)\b\D{0,12}?(10|[1-9](?:\.5)?)\b/i);
  return m ? { company: m[1].toUpperCase(), grade: m[2] } : null;
}

/**
 * Is this listing the same card? Strict on purpose: a missed deal costs
 * nothing, a wrong match costs money. Year, player, card number, grade and
 * every parallel word must agree both ways.
 */
export function sameCard(c: Comp, listingTitle: string): boolean {
  if (BAD.test(listingTitle)) return false;
  const t = words(listingTitle);
  const name = words(`${c.cardName} ${c.variation ?? ''}`);
  const last = norm(c.subject).replace(/\b(jr|sr|ii|iii)\b\.?/g, '').trim().split(/\s+/).pop() ?? '';
  if (last.length < 3 || !t.includes(last.replace(/[^a-z0-9-]/g, ''))) return false;
  const year = (c.year ?? c.cardName).match(/(19|20)\d{2}/)?.[0];
  if (!year || !t.includes(year)) return false;
  const a = gradeOf(c.condition);
  const b = gradeOf(listingTitle);
  if (!b && /\b(psa|bgs|sgc|cgc|graded)\b/i.test(listingTitle)) return false; // graded, but not saying the grade
  if (!!a !== !!b || (a && b && (a.company !== b.company || a.grade !== b.grade))) return false;
  const number = (c.number ?? '').toLowerCase().replace(/^#/, '');
  if (!number) return false;
  const flat = (s: string) => s.replace(/[^a-z0-9]/g, '');
  if (!t.split(' ').some((w) => flat(w) === flat(number))) return false;
  // Most of the set's own words must be there ("Z-Force" isn't enough for "Z-Force Slam Cam").
  const set = words(c.setName ?? '').trim().split(' ').filter((w) => w.length > 2 && !/^\d/.test(w) && !SET_NOISE.has(w));
  if (!set.length || set.filter((w) => flat(t).includes(flat(w))).length / set.length < 0.75) return false;
  for (const p of PARALLEL) if (name.includes(p) !== t.includes(p)) return false;
  // Print runs (/25) must agree when either side names one.
  const run = (s: string) => s.match(/\/\s?(\d{1,4})\b/)?.[1] ?? null;
  return !(run(name) && run(t) && run(name) !== run(t)) && !(run(t) && !run(name));
}

export interface Deal { listingId: string | null; title: string; price: number; url: string | null; imageUrl: string | null; auction: boolean; value: number | null; valueDate: string | null; discount: number | null; why: string; ceiling: number | null }

/** Highest price that still leaves `margin` after eBay's fees when resold at `value`. */
export const buyCeiling = (value: number, fees = 0.1325, margin = 0.1) => Math.floor((value * (1 - fees)) / (1 + margin));

/**
 * The best listing for one card, if it's a real bargain. Card Ladder's value
 * can lag: when several sellers ask less than it, THEY are the market, so the
 * fair price is the lower of Card Ladder's value and the typical ask.
 */
export function dealsFor(c: Comp, listings: Listing[]): Deal[] {
  const same = listings.filter((l) => sameCard(c, l.title));
  const good = same.filter((l) => l.price >= c.value * 0.35 && (l.sellerFeedbackPct === null || l.sellerFeedbackPct >= 97)); // under 35% is nearly always a wrong match or a scam
  const out: Deal[] = [];
  for (const l of good) {
    const others = same.filter((x) => x !== l && !x.isAuction).map((x) => x.price);
    const ask = others.length ? median(others) : null;
    const fair = ask !== null ? Math.min(c.value, ask) : c.value;
    const ceiling = buyCeiling(fair);
    if (l.price > ceiling) continue;
    out.push({
      listingId: l.externalId, title: l.title, price: l.price, url: l.url, imageUrl: l.imageUrl, auction: l.isAuction,
      value: c.value, valueDate: c.valueDate, discount: round2(1 - l.price / fair), ceiling,
      why: `${l.isAuction ? 'Auction now at' : 'Asking'} ${usd(l.price)}. Card Ladder: ${usd(c.value)} on ${c.valueDate}. ${others.length ? `${others.length} other seller${others.length === 1 ? ' asks' : 's typically ask'} ${usd(ask!)}.` : 'No other listing to compare, so check recent sales first.'} Pay up to ${usd(ceiling)}.`,
    });
  }
  return out.sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).slice(0, 1);
}

/** Cards to price-check: liquid, recently valued, and from players that work for the owner. */
export function cardsToHunt(ledger: Ledger, values: Map<string, { value: number; date: string }>, players: PlayerIdea[], limit = 60, predictions = new Map<string, number>()): Comp[] {
  const good = new Map(players.map((p, i) => [p.name, players.length - i]));
  const seen = new Set<string>();
  const comp = (c: LedgerCard): Comp | null => {
    const key = valueKey(c);
    const v = values.get(key);
    if (!v || v.value < 40 || c.quantity !== 1 || !c.number || !c.subject) return null;
    return { key, cardName: c.cardName, subject: c.subject, year: c.year, setName: c.setName, number: c.number, variation: c.variation, condition: c.condition, value: v.value, valueDate: v.date };
  };
  return ledger.cards
    .filter(c => c.collection === 'BUSINESS')
    .map((c) => ({ c, k: comp(c), rank: Math.max(-15, Math.min(15, 100 * (predictions.get(valueKey(c)) ?? 0))) + (good.get(norm(c.subject)) ?? 0) * 10 + (c.status === 'SOLD' ? 5 : 0) }))
    .filter((x): x is { c: LedgerCard; k: Comp; rank: number } => x.k !== null)
    .sort((a, b) => b.rank - a.rank || b.k.valueDate.localeCompare(a.k.valueDate) || b.k.value - a.k.value)
    .filter(({ k }) => {
      const id = `${norm(k.cardName)}|${k.condition ?? ''}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, limit)
    .map((x) => x.k);
}

/** Short eBay search for a card: year, set words, player, number, grade. */
export function searchText(c: Comp): string {
  const year = (c.year ?? c.cardName).match(/(19|20)\d{2}/)?.[0] ?? '';
  const g = gradeOf(c.condition);
  return [year, c.subject, (c.number ?? '').replace(/^#/, ''), g ? `${g.company} ${g.grade}` : ''].filter(Boolean).join(' ').slice(0, 95);
}

// ── pictures ──

export interface Picture {
  image: string;
  title: string;
  url: string | null;
  /** What other sellers ask, when at least 2 do. */
  ask: number | null;
  listings: number;
}

const toPicture = (same: Listing[]): Picture | null => {
  const l = same.find((x) => x.imageUrl);
  if (!l) return null;
  const asks = same.filter((x) => !x.isAuction).map((x) => x.price);
  return { image: l.imageUrl!.replace(/s-l\d+(?=\.)/, 's-l500'), title: l.title, url: l.url, ask: asks.length >= 2 ? round2(median(asks)) : null, listings: asks.length };
};

const GRADE = /\b(psa|bgs|sgc|cgc)\b\D{0,12}?(10|[1-9](\.5)?)\b|\b(gem mint|gem mt|mint|graded)\b/gi;

/** A listing picture of the same card: same grade if there is one, otherwise the same card in any grade. */
export function pictureFor(c: Comp, listings: Listing[]): Picture | null {
  const exact = toPicture(listings.filter((l) => sameCard(c, l.title)));
  if (exact) return exact;
  const any = toPicture(listings.filter((l) => sameCard({ ...c, condition: null }, l.title.replace(GRADE, ' '))));
  return any && { ...any, ask: null, listings: 0 }; // another grade's price says nothing about this one
}

/** For a card that's only typed in: a listing whose title has every word, at the same grade. */
export function pictureByText(q: string, listings: Listing[]): Picture | null {
  const want = words(q).trim().split(' ').filter((w) => w.length > 1);
  const a = gradeOf(q);
  return toPicture(listings.filter((l) => {
    const t = words(l.title);
    const b = gradeOf(l.title);
    return !BAD.test(l.title) && want.every((w) => t.includes(w)) && a?.company === b?.company && a?.grade === b?.grade;
  }));
}
