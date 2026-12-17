import { isPlatformVenue, TRADE_KEYWORDS } from './constants';
import type { Lot } from './ownerSheets';
import { NICK } from './search';
import { round2 } from './types';
import type { Ledger, LedgerCard } from './types';

/**
 * Which "cash sales" were probably trades? Card Ladder can't say, so this
 * gathers evidence and leaves the call to the owner. It never changes anything:
 * turning a sale into a trade moves sales tax, so each one is confirmed by hand.
 */

export interface TradeFlag {
  disposalId: number;
  cardId: number;
  cardName: string;
  date: string;
  proceeds: number;
  confidence: 'strong' | 'possible';
  reasons: string[];
  /** Same-day cards that could be what came back. */
  received: { id: number; cardName: string; costBasis: number }[];
}

const STOP = new Set([
  'psa', 'bgs', 'sgc', 'auto', 'rookie', 'the', 'and', 'lot', 'blue', 'red', 'green', 'gold', 'orange', 'purple', 'silver', 'yellow', 'pink',
  'black', 'patch', 'case', 'hit', 'prizm', 'chrome', 'topps', 'bowman', 'refractor', 'wave', 'mosaic', 'raw', 'base', 'card', 'cards',
]);

/** Does a short sheet name ("Wemby Purple") plausibly mean this card? */
export function nameMatches(short: string, card: { cardName: string; subject: string | null }): boolean {
  const full = `${card.subject ?? ''} ${card.cardName}`.toLowerCase();
  const words = short.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w));
  // "Shohei Green" can't be a card with no green in its name.
  const colors = short.toLowerCase().match(/\b(blue|red|green|gold|orange|purple|silver|yellow|pink|black|aqua)\b/g) ?? [];
  if (colors.some((c) => !full.includes(c))) return false;
  // Short names only count together: "Bo Nix".
  if (words.length > 1 && words.join(' ').length >= 5 && full.includes(words.join(' '))) return true;
  return words.some((w) => {
    const alias = NICK[w];
    if (alias && full.includes(alias)) return true;
    return w.length >= 4 && full.includes(w) && new RegExp(`\\b${w}`).test(full);
  });
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/**
 * One card, or two, whose recorded cost is exactly the sale price. On a busy
 * show day round prices match by chance, so those days need an unusual price.
 */
function sameValue(day: LedgerCard[], price: number): LedgerCard[] {
  const busy = day.length > 6;
  if (busy && price % 5 === 0) return [];
  const one = day.find((c) => near(c.costBasis, price, 0.005));
  if (one) return [one];
  if (busy) return [];
  for (let i = 0; i < day.length; i++) {
    for (let j = i + 1; j < day.length; j++) if (near(day[i].costBasis + day[j].costBasis, price, 0.005)) return [day[i], day[j]];
  }
  return [];
}

export function flagTrades(ledger: Ledger, lots: Lot[] = [], dismissed: Set<number> = new Set()): TradeFlag[] {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const byDay = new Map<string, LedgerCard[]>();
  for (const c of ledger.cards) {
    if (c.dateAcquired && c.receivedInTradeId == null) byDay.set(c.dateAcquired, [...(byDay.get(c.dateAcquired) ?? []), c]);
  }
  const tradedItems = lots.flatMap((l) => l.items.filter((i) => i.status === 'traded' && i.amount).map((i) => ({ ...i, lot: l.name })));
  const used = new Set<number>();

  const out: TradeFlag[] = [];
  const sales = ledger.disposals.filter((d) => d.type === 'SALE' && !dismissed.has(d.id)).sort((a, b) => b.date.localeCompare(a.date));
  for (const d of sales) {
    const card = cards.get(d.cardId);
    if (!card) continue;
    const reasons: string[] = [];
    const fromSheet = tradedItems.find((i) => !used.has(i.row) && near(i.amount!, d.proceeds, 1) && nameMatches(i.name, card));
    if (fromSheet) {
      used.add(fromSheet.row);
      reasons.push(`Your Lots sheet marks "${fromSheet.name}" at $${fromSheet.amount} as traded (${fromSheet.lot}, row ${fromSheet.row})`);
    }
    const platform = isPlatformVenue(d.venue);
    if (TRADE_KEYWORDS.test(d.notes ?? '')) reasons.push(`The note says "${d.notes!.slice(0, 80)}"`);
    const day = (byDay.get(d.date) ?? []).filter((c) => c.id !== d.cardId && c.costBasis > 0 && !isPlatformVenue(c.source));
    // Only an exact price match counts: at a show, buying something the same day is normal.
    const match = d.proceeds >= 50 && !platform ? sameValue(day, d.proceeds) : [];
    if (match.length) reasons.push(`You picked up ${match.length === 1 ? 'a card' : 'two cards'} worth exactly $${round2(match.reduce((s, c) => s + c.costBasis, 0))} the same day`);
    if (!reasons.length || (platform && !fromSheet)) continue;
    out.push({
      disposalId: d.id, cardId: card.id, cardName: card.cardName, date: d.date, proceeds: d.proceeds,
      confidence: fromSheet || reasons.length > 1 ? 'strong' : 'possible', reasons,
      received: (match.length ? match : day).slice(0, 8).map((c) => ({ id: c.id, cardName: c.cardName, costBasis: c.costBasis })),
    });
  }
  return out.sort((a, b) => (a.confidence === b.confidence ? b.date.localeCompare(a.date) : a.confidence === 'strong' ? -1 : 1));
}
