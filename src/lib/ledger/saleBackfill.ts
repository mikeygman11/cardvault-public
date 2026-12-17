import { paidHowPatch, type PaidHow } from './rules';
import { textMatches } from './search';
import { nameMatches } from './tradeFlags';
import { round2 } from './types';
import type { Ymd } from './types';

/**
 * Reads a filled-in spreadsheet that says how each card was paid for: cash,
 * trade, or some of each. Works with the sheet the app hands out (matched by
 * card #) and with the owner's own list (matched by name and price). It only
 * works out what would change; saving is a separate step.
 */

export interface PaidSale { id: number; cardId: number; cardName: string; subject: string | null; date: Ymd; total: number; how: PaidHow; cash: number | null }
export interface PaidChange { id: number; how: PaidHow; cash: number | null }
export interface BackfillResult { changes: PaidChange[]; same: number; blank: number; problems: { row: number; text: string }[] }

export const BACKFILL_HEADERS = ['Card #', 'Card', 'Date', 'Show or venue', 'Went for', 'Cash, trade or both', 'Cash part'] as const;
export const HOW_LABEL: Record<PaidHow, string> = { CASH: 'Cash', TRADE: 'Trade', BOTH: 'Both' };

export function readHow(v: unknown): PaidHow | null | 'unknown' {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(b|both|p|part|partial|mixed|split)\b|cash.*(trade|card)|(trade|card).*cash|part/.test(s)) return 'BOTH';
  if (/^(t|trade|traded|cards?)$/.test(s)) return 'TRADE';
  if (/^(c|cash|s|sale|sold|cash sale)$/.test(s)) return 'CASH';
  return 'unknown';
}

const amount = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : null;
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(s) ? round2(Number(s)) : null;
};
const day = (v: unknown): number | null => {
  if (v instanceof Date) return Math.floor(v.getTime() / 86_400_000);
  if (typeof v === 'number' && v > 30_000 && v < 80_000) return Math.floor(v) - 25_569; // Excel's day count
  const s = String(v ?? '').trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (iso) return Date.UTC(+iso[1], +iso[2] - 1, +iso[3]) / 86_400_000;
  if (us) return Date.UTC(+us[3] < 100 ? 2000 + +us[3] : +us[3], +us[1] - 1, +us[2]) / 86_400_000;
  return null;
};

const COLUMNS: [key: 'id' | 'how' | 'cash' | 'total' | 'date' | 'name', RegExp][] = [
  ['id', /^(card\s*)?(#|id|no\.?|number)$/i],
  ['how', /trade|^how|^type$|^paid( with)?$/i],
  ['cash', /^cash/i],
  ['total', /^(went for|price|sold( for)?|sale price|total|amount|proceeds|value)$/i],
  ['date', /date/i],
  ['name', /^(card( name)?|name|item|player|description)$/i],
];

export function readBackfill(rows: unknown[][], sales: PaidSale[]): BackfillResult {
  const out: BackfillResult = { changes: [], same: 0, blank: 0, problems: [] };
  let head = -1;
  let col: Partial<Record<(typeof COLUMNS)[number][0], number>> = {};
  for (let r = 0; r < Math.min(rows.length, 10) && head < 0; r++) {
    const found: typeof col = {};
    (rows[r] ?? []).forEach((c, i) => {
      const hit = COLUMNS.find(([k, re]) => found[k] === undefined && re.test(String(c ?? '').trim()));
      if (hit) found[hit[0]] = i;
    });
    if ((found.id !== undefined || found.name !== undefined) && (found.how !== undefined || found.cash !== undefined)) { head = r; col = found; }
  }
  if (head < 0) {
    out.problems.push({ row: 1, text: 'I need a heading row with "Card #" (or "Card") and "Cash, trade or both" or "Cash part". Download the sheet here for one that\'s set up.' });
    return out;
  }

  const byCard = new Map(sales.map((s) => [s.cardId, s]));
  const seen = new Set<number>();
  for (let r = head + 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    const at = (k: keyof typeof col) => (col[k] === undefined ? undefined : cells[col[k]!]);
    const row = r + 1;
    const howCell = readHow(at('how'));
    const cashCell = amount(at('cash'));
    if (howCell === null && cashCell === null) { if (cells.some((c) => String(c ?? '').trim())) out.blank++; continue; }

    const name = String(at('name') ?? '').trim();
    const id = Number(String(at('id') ?? '').replace('#', '').trim()) || null;
    const total = amount(at('total'));
    const label = id ? `#${id}` : `"${name.slice(0, 60)}"`;
    const problem = (text: string) => out.problems.push({ row, text: `${label}: ${text}` });
    let sale = id ? byCard.get(id) : undefined;
    if (id && !sale) { problem("isn't a card you've sold or traded."); continue; }
    if (!sale) {
      if (!name) { problem('no card # or name.'); continue; }
      const when = day(at('date'));
      const fits = (test: (s: PaidSale) => boolean) => sales.filter((s) =>
        !seen.has(s.id) && test(s) && (total === null || Math.abs(s.total - total) <= 1)
        && (when === null || Math.abs(Date.parse(`${s.date}T00:00:00Z`) / 86_400_000 - when) <= 3));
      let hits = fits((s) => textMatches(name, `${s.subject ?? ''} ${s.cardName}`));
      if (!hits.length) hits = fits((s) => nameMatches(name, s));
      if (hits.length !== 1) { problem(hits.length ? `fits ${hits.length} sales. Add the card #, price or date.` : 'no sale matches.'); continue; }
      sale = hits[0];
    }
    if (seen.has(sale.id)) { problem('is in the sheet twice. I used the first one.'); continue; }
    seen.add(sale.id);
    if (howCell === 'unknown') { problem(`I can't read "${String(at('how')).slice(0, 30)}". Use Cash, Trade or Both.`); continue; }
    if (id && total !== null && Math.abs(total - sale.total) > 0.01) problem(`the app has it at $${sale.total}, not $${total}. I kept $${sale.total}; change prices on Sales.`);

    // An amount on its own says enough: all of it is cash, none of it is a trade.
    let how: PaidHow = howCell ?? (cashCell! >= sale.total ? 'CASH' : cashCell! > 0 ? 'BOTH' : 'TRADE');
    if (how === 'TRADE' && cashCell) how = 'BOTH';
    let cash: number | null = null;
    try {
      cash = paidHowPatch(sale.total, how, cashCell).cashReceived;
    } catch (e) {
      problem(e instanceof Error ? e.message : 'check the cash part.');
      continue;
    }
    if (how === sale.how && (cash ?? 0) === (sale.cash ?? 0)) { out.same++; continue; }
    out.changes.push({ id: sale.id, how, cash });
  }
  return out;
}

/**
 * Split one cash amount over several cards by what each went for ("these five
 * went for $900 in cards and $300 cash"). Cents land on the last card.
 */
export function spreadCash(totals: number[], cash: number): number[] {
  const all = totals.reduce((a, b) => a + b, 0);
  if (!(all > 0)) return totals.map(() => 0);
  let left = round2(cash);
  return totals.map((t, i) => {
    const part = i === totals.length - 1 ? left : round2((cash * t) / all);
    left = round2(left - part);
    return part;
  });
}
