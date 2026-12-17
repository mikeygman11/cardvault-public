import type { WorkBook, WorkSheet } from 'xlsx';
import { round2 } from './types';

/**
 * Reads the owner's two spreadsheets into plain data.
 *  - Lots.xlsx: deals with the cards in each, what was paid, what came back.
 *    Includes bulk and small cards that Card Ladder never sees.
 *  - Card Purchases Download.xlsx: the real net amount spent on cards.
 * Column meanings were worked out from the sheets themselves; anything odd is
 * reported in `warnings` instead of being silently fixed.
 */

export type LotItemStatus = 'sold' | 'traded' | 'open';
export interface LotItem { row: number; name: string; amount: number | null; status: LotItemStatus; cost: number | null }
export interface Lot {
  row: number;
  name: string;
  paid: number | null;
  /** What came back, as the sheet totals it. */
  sold: number | null;
  /** The sheet's own result; null when it hasn't been scored yet. */
  result: number | null;
  items: LotItem[];
  costTerms: number[];
}
export interface LotsData {
  lots: Lot[];
  totals: { lots: number; paid: number; sold: number; result: number; sheetResult: number | null };
  warnings: string[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isTrade = (v: unknown) => /^(t|trade|traded)$/i.test(str(v));

type Cell = { v?: unknown; f?: string } | undefined;
const getter = (ws: WorkSheet) => (c: string, r: number) => ws[`${c}${r}`] as Cell;
const lastRow = (ws: WorkSheet) => Number((ws['!ref'] ?? 'A1:A1').split(':').pop()!.replace(/\D/g, '')) || 1;

/** The plain numbers added up in a formula like "400+330+295". */
export function formulaTerms(f: string | undefined): number[] {
  if (!f || !/^[=\d.+\-\s]+$/.test(f)) return [];
  return (f.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
}

function item(row: number, name: string, c: unknown, d: unknown, e: unknown, f: unknown): LotItem {
  const amount = num(d) ?? num(c);
  const status: LotItemStatus = [c, d, e, f].some(isTrade)
    ? 'traded'
    : /^n$/i.test(str(c)) ? 'open' : amount !== null || /^y$/i.test(str(c)) ? 'sold' : 'open';
  return { row, name, amount, status, cost: null };
}

export function parseLots(wb: WorkBook): LotsData {
  const ws = wb.SheetNames.map((n) => wb.Sheets[n]).find((s) => /^lot$/i.test(str(s.A1?.v)) && /^card$/i.test(str(s.B1?.v)));
  if (!ws) throw new Error('No sheet with "Lot" and "Card" columns in this workbook.');
  const at = getter(ws);
  const lots: Lot[] = [];
  let lot: Lot | null = null;
  let blank = true;
  // Numbers in the result column that aren't a deal's result still get summed by the sheet.
  const stray: { row: number; amount: number; lot: string }[] = [];

  for (let r = 2; r <= lastRow(ws); r++) {
    const [a, b, c, d, e, f, g] = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((x) => at(x, r)?.v);
    if ([a, b, c, d, e, f, g].every((x) => x === undefined || x === null || str(x) === '' && typeof x === 'string')) { blank = true; continue; }
    const name = str(a);
    const paid = num(e);
    // A new deal has a number under "Paid" (a card row can carry one too, marked "trade").
    const starts = (paid !== null && !isTrade(f)) || (blank && !!name && !str(b) && paid === null);
    if (starts && lot && lot.paid === null && !lot.items.length && !name) {
      // The name was typed on its own row above the numbers.
      Object.assign(lot, { row: r, paid, sold: num(f), result: num(g), costTerms: formulaTerms(at('E', r)?.f) });
      if (str(b)) lot.items.push(item(r, str(b), c, d, e, f));
    } else if (starts) {
      lot = { row: r, name, paid, sold: num(f), result: num(g), items: [], costTerms: formulaTerms(at('E', r)?.f) };
      if (num(g) === null && num(d) !== null && num(f) !== null && paid !== null && Math.abs(num(d)! - paid - num(f)!) < 0.01) {
        // One deal is typed a column to the left: sold under "Sold for", result under "$ Sold".
        lot.sold = num(d);
        lot.result = num(f);
      } else if (str(b)) {
        lot.items.push(item(r, str(b), c, d, e, f));
      }
      lots.push(lot);
    } else if (lot) {
      if (num(g) !== null) stray.push({ row: r, amount: num(g)!, lot: lot.name });
      if (!lot.name && name) lot.name = name;
      if (str(b)) lot.items.push({ ...item(r, str(b), c, d, e, f), cost: num(a) });
    }
    blank = false;
  }
  for (const l of lots) if (!l.name) l.name = l.items.length ? `${l.items.slice(0, 2).map((i) => i.name).join(', ')} lot` : `Lot on row ${l.row}`;

  const totals = {
    lots: lots.length,
    paid: round2(lots.reduce((s, l) => s + (l.paid ?? 0), 0)),
    sold: round2(lots.reduce((s, l) => s + (l.sold ?? 0), 0)),
    result: round2(lots.reduce((s, l) => s + (l.result ?? 0), 0)),
    sheetResult: num(ws.J1?.v),
  };
  const warnings = [
    ...stray.map((x) => `Row ${x.row} has ${usd(x.amount)} in the ROI column inside "${x.lot}". It isn't a deal's result, but your "All Lots" total adds it in.`),
    ...lots.filter((l) => l.result !== null && num(at('G', l.row)?.v) === null).map((l) => `"${l.name}" (row ${l.row}) is typed one column to the left, so its ${usd(l.result!)} result is missing from your "All Lots" total.`),
    ...lotWarnings(lots),
  ];
  return { lots, totals, warnings };
}

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** Deals that look entered twice, and unsold cards counted as money in. */
export function lotWarnings(lots: Lot[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lots.length; i++) {
    for (let j = i + 1; j < lots.length; j++) {
      const [a, b] = [lots[i], lots[j]];
      const small = Math.min(a.costTerms.length, b.costTerms.length);
      if (small < 3) continue;
      const left = [...b.costTerms];
      const shared = a.costTerms.filter((t) => {
        const k = left.indexOf(t);
        if (k < 0) return false;
        left.splice(k, 1);
        return true;
      }).length;
      if (shared / small >= 0.8) {
        out.push(`"${a.name}" (row ${a.row}) and "${b.name}" (row ${b.row}) look like the same deal entered twice: they share ${shared} of the same costs. Both results (${usd(a.result ?? 0)} and ${usd(b.result ?? 0)}) are in your total.`);
      }
    }
  }
  for (const l of lots) {
    const unsold = l.items.filter((i) => i.status === 'open' && i.amount);
    if (unsold.length && l.sold !== null) out.push(`"${l.name}" counts ${unsold.map((i) => `${i.name} (${usd(i.amount!)})`).join(', ')} as money in, but it's marked not sold.`);
  }
  return out;
}

// ── Budget ──

export type BudgetKind = 'bought' | 'sales' | 'supplies' | 'other';
export interface BudgetLine { cell: string; label: string; kind: BudgetKind; amount: number }
export interface BudgetData {
  lines: BudgetLine[];
  /** The sheet's own "Net cards" figure. */
  net: number;
  /** Net after removing anything the sheet adds twice. */
  correctedNet: number;
  countedTwice: number;
  totals: Record<BudgetKind, number>;
  cardLadderValue: number | null;
  warnings: string[];
}

const BUDGET_LABELS: [RegExp, string, BudgetKind][] = [
  [/^total cards$/i, 'Whatnot orders', 'bought'],
  [/^ebay cards$/i, 'eBay purchases', 'bought'],
  [/^misc cards/i, 'Shows, Arena Club and other', 'bought'],
  [/^sales$/i, 'Sales (eBay, shows, bulk, trade cash)', 'sales'],
  [/supplies$/i, 'Supplies and grading', 'supplies'],
  [/^card case$/i, 'Card case', 'supplies'],
];

/** The cell to the right: "U4" → "V4", "Z4" → "AA4". */
export function cellRight(cell: string): string {
  const m = cell.match(/^([A-Z]+)(\d+)$/)!;
  let n = 1;
  let base = 0;
  for (const ch of m[1]) base = base * 26 + ch.charCodeAt(0) - 64;
  n += base;
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return `${s}${m[2]}`;
}

export function parseBudget(wb: WorkBook): BudgetData {
  const ws = wb.SheetNames.map((n) => wb.Sheets[n]).find((s) => Object.keys(s).some((k) => /^[A-Z]+1$/.test(k) && /^total cards$/i.test(str(s[k]?.v))));
  if (!ws) throw new Error('No sheet with a "TOTAL CARDS" column in this workbook.');
  const cells = ws as unknown as Record<string, Cell>;
  const labelled = (re: RegExp): string | undefined => Object.keys(cells).find((k) => k[0] !== '!' && re.test(str(cells[k]?.v)));
  const netLabel = labelled(/^net cards$/i);
  const cardLadder = labelled(/^card ladder$/i);
  if (!netLabel) throw new Error('Couldn\'t find "Net cards" in this workbook.');
  const netCell = ws[cellRight(netLabel)] as Cell;
  const net = num(netCell?.v);
  const refs = Array.from(new Set((netCell?.f ?? '').match(/[A-Z]+\d+/g) ?? []));
  if (net === null || refs.length < 3) throw new Error('"Net cards" isn\'t a formula over your totals, so it can\'t be broken down.');

  const lines: BudgetLine[] = refs.map((ref) => {
    const col = ref.replace(/\d+/g, '');
    const row = Number(ref.replace(/\D/g, ''));
    const hit = row === 2 ? BUDGET_LABELS.find(([re]) => re.test(str(ws[`${col}1`]?.v))) : undefined;
    const above = str(ws[`${col}${row - 1}`]?.v);
    return { cell: ref, label: hit?.[1] ?? (row > 2 && above ? above : `No heading (cell ${ref})`), kind: hit?.[2] ?? 'other', amount: round2(num(ws[ref]?.v) ?? 0) };
  });

  const warnings: string[] = [];
  let twice = 0;
  for (const a of refs) {
    for (const b of refs) {
      const f = (ws[b] as Cell)?.f ?? '';
      const used: string[] = f.match(/[A-Z]+\d+/g) ?? [];
      if (a === b || !used.includes(a)) continue;
      const line = lines.find((l) => l.cell === a)!;
      twice += line.amount;
      warnings.push(`${line.label} (${usd(line.amount)}) is counted twice: once by itself in ${a}, and again inside ${b}.`);
    }
  }
  for (const l of lines) {
    if (l.label.startsWith('No heading') && l.amount) warnings.push(`Cell ${l.cell} changes your net by ${usd(l.amount)} but has no heading. ${l.amount < 0 ? 'It looks like refunds.' : ''}`.trim());
  }
  const totals: Record<BudgetKind, number> = { bought: 0, sales: 0, supplies: 0, other: 0 };
  for (const l of lines) totals[l.kind] = round2(totals[l.kind] + l.amount);
  return {
    lines, net: round2(net), correctedNet: round2(net - twice), countedTwice: round2(twice), totals,
    cardLadderValue: cardLadder ? num(ws[cellRight(cardLadder)]?.v) : null, warnings,
  };
}

// ── Budget vs the app ──

export interface NetCostRow { label: string; budget: number; app: number; gap: number; meaning: string }
export interface AppSpend { purchases: number; expenses: number; cashSales: number; tradeCashReceived: number; tradeCashPaid: number; net: number }

/** Line up the budget's real money with what the app (seeded from Card Ladder) knows about. */
export function reconcileBudget(b: BudgetData, app: AppSpend): NetCostRow[] {
  const row = (label: string, budget: number, inApp: number, over: string, under: string): NetCostRow => {
    const gap = round2(budget - inApp);
    return { label, budget: round2(budget), app: round2(inApp), gap, meaning: Math.abs(gap) < 1 ? 'They agree.' : gap > 0 ? over : under };
  };
  return [
    row('Spent on cards', b.totals.bought, app.purchases + app.tradeCashPaid,
      'Buys in your budget that the app never saw: bulk, breaks and small cards.',
      'The app counts more buying than your budget does. Usually that is cards you got in trades, logged as if you paid cash.'),
    row('Money back from sales', -b.totals.sales, app.cashSales + app.tradeCashReceived,
      'Sales in your budget that the app never saw, such as bulk.',
      'The app counts more cash from sales than your budget does. Usually that is trades logged as cash sales.'),
    row('Supplies, grading, fees and refunds', b.totals.supplies + b.totals.other - b.countedTwice, app.expenses,
      "Costs in your budget that aren't logged as expenses in the app.",
      'The app has expenses your budget doesn\'t.'),
    row('Net cost of all your cards', b.correctedNet, app.net,
      'Your budget says you have more cash in cards than the app shows.',
      'Your budget says you have less cash in cards than the app shows.'),
  ];
}
