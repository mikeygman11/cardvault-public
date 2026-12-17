import { isPlatformVenue } from './constants';
import { showsIn, type ShowBook, type ShowCards } from './cardBooks';
import { lateShowSales } from './shows';
import { round2, type Ledger, type LedgerDisposal } from './types';
import type { ClSoldRow } from './cardLadder';

type Sold = Pick<ClSoldRow, 'cardName' | 'dateSold' | 'soldPrice'>;
type Group = ShowBook & { cards: ShowCards | null };

// Repeated copies of the same card can sell for the same price. Consume each export row once.
export function showReview(ledger: Ledger, groups: Group[], rows: Sold[]) {
  const key = (name: string, day: string, value: number) =>
    JSON.stringify([name.trim().toLowerCase(), day, round2(value)]);
  const counts = new Map<string, number>();
  for (const row of rows) if (row.dateSold) {
    const k = key(row.cardName, row.dateSold, row.soldPrice);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const cards = new Map(ledger.cards.map(c => [c.id, c]));
  const matched = new Set<number>();
  const late = lateShowSales(ledger);
  const lateIds = new Set(Array.from(late.values()).flat().map(d => d.id));
  const days = new Map<string, LedgerDisposal[]>();
  for (const d of [...ledger.disposals].sort((a, b) => a.id - b.id)) {
    const c = cards.get(d.cardId);
    if (!c) continue;
    const k = key(c.cardName, d.date, d.proceeds);
    const n = counts.get(k) ?? 0;
    if (n) { matched.add(d.id); counts.set(k, n - 1); }
    if (c.collection !== 'BUSINESS' || d.type !== 'SALE' || d.showId != null || lateIds.has(d.id) ||
        d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue) || isPlatformVenue(d.notes) ||
        ledger.shows.some(s => s.startDate <= d.date && d.date <= s.endDate)) continue;
    days.set(d.date, [...(days.get(d.date) ?? []), d]);
  }
  const sum = (ds: LedgerDisposal[]) => round2(ds.reduce((a, d) => a + d.proceeds, 0));
  const pending = groups.filter(g => g.lines.length && !g.cards);
  return groups.map(g => {
    const events = ledger.shows.filter(s => g.id === 'show|' + s.id ||
      (g.lines.length && s.startDate.startsWith(g.month) && g.cards?.names.includes(s.name)));
    const sales = ledger.disposals.filter(d => d.type === 'SALE' && events.some(s => s.id === d.showId));
    const hits = sales.filter(d => matched.has(d.id));
    const later = events.flatMap(s => late.get(s.id) ?? []).filter(d => matched.has(d.id) && !isPlatformVenue(d.notes));
    const possible = events.length ? [] : Array.from(days, ([day, ds]) => {
      if (!day.startsWith(g.month)) return null;
      const named = new Set(ds.flatMap(d => showsIn(d.venue ?? '', d.notes ?? '')));
      const byName = g.name.split(' + ').some(n => named.has(n) && n !== 'Unnamed card show');
      if (named.size && !byName) return null;
      const exact = ds.filter(d => matched.has(d.id));
      if (!exact.length || (!byName && exact.length < 5)) return null;
      return { day, byName, count: exact.length, proceeds: sum(exact) };
    }).filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => Number(b.byName) - Number(a.byName) || b.count - a.count || a.day.localeCompare(b.day));
    return {
      ...g,
      review: {
        hasExport: rows.length > 0, linked: sales.length, matched: hits.length, proceeds: sum(hits),
        dates: events.map(s => s.startDate === s.endDate ? s.startDate : s.startDate + ' to ' + s.endDate),
        late: later.length, lateValue: sum(later), possible,
        sharedMonth: pending.filter(p => p.month === g.month).length > 1,
      },
    };
  });
}
