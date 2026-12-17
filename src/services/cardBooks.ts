import { randomUUID } from 'crypto';
import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { showReview } from '@/lib/ledger/showReview';
import type { ClSoldRow } from '@/lib/ledger/cardLadder';
import {
  appShows, BUDGET_COLUMNS, budgetRow, COSTS, GROUPS, looksBackwards, nameLines, showBooks, showCards, spentAndSold, totals, withEdits, yearLines,
  type BookLine, type BooksData, type Edit, type Group,
} from '@/lib/ledger/cardBooks';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { round2, type Ledger, type Ymd } from '@/lib/ledger/types';
import { syncLedgerToSheet } from './googleSheets';
import { addExpense, LedgerError, type Ctx } from './ledgerService';

/**
 * The owner's card money for a year: the budget's card lines with their
 * corrections, the app's own records for months the budget doesn't cover yet,
 * and money lines typed in. Corrections and typed lines are kept beside the
 * ledger, not in it: they have no card attached.
 */

const EDITS = 'books-edits';
interface Edits { groups: Record<string, string>; added: BookLine[] }

async function readEdits(userId: string): Promise<Edits> {
  const r = await prisma.sheetImport.findFirst({ where: { userId, kind: EDITS }, orderBy: { id: 'desc' } });
  const d = (r?.data ?? {}) as Partial<Edits>;
  return { groups: d.groups ?? {}, added: d.added ?? [] };
}

/** One row per user, changed under a lock so two quick taps can't lose each other. */
async function changeEdits(userId: string, fn: (e: Edits) => void) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${EDITS}:${userId}`}))`;
    const r = await tx.sheetImport.findFirst({ where: { userId, kind: EDITS }, orderBy: { id: 'desc' } });
    const d = (r?.data ?? {}) as Partial<Edits>;
    const e: Edits = { groups: d.groups ?? {}, added: d.added ?? [] };
    fn(e);
    if (r) await tx.sheetImport.update({ where: { id: r.id }, data: { data: e as object } });
    else await tx.sheetImport.create({ data: { userId, kind: EDITS, fileName: '', data: e as object } });
  });
  await syncLedgerToSheet(userId);
}

export interface Books {
  source: { fileName: string; uploadedAt: Date; lastMonth: string } | null;
  years: string[];
  year: string;
  lines: BookLine[];
  totals: ReturnType<typeof totals>;
  /** Costs less refunds. Cash taken to shows isn't a cost. */
  spent: number;
  sold: number;
  months: { month: string; spent: number; sold: number }[];
  shows: ReturnType<typeof showReview>;
  looseTables: BookLine[];
  /** Lines that look like money in but are written down as money out. */
  backwards: string[];
  /** Lines the budget doesn't have yet. */
  notInBudget: number;
}

export async function readBooks(userId: string, want?: string, given?: Ledger): Promise<Books> {
  const [stored, edits, ledger, carried, run] = await Promise.all([
    prisma.sheetImport.findMany({ where: { userId, kind: 'books' }, orderBy: { id: 'desc' }, take: 12 }),
    readEdits(userId),
    given ?? loadLedger(prisma, userId),
    prisma.showCash.findMany({ where: { userId } }),
    prisma.reconcileRun.findFirst({ where: { userId, status: 'APPLIED', kind: { contains: 'sold' } }, orderBy: { id: 'desc' }, select: { diff: true } }),
  ]);
  const files = (run?.diff as { files?: { kind: string; rows: ClSoldRow[] }[] } | null)?.files ?? [];
  const amount = (x: { toString(): string } | null) => (x === null ? null : Number(x));
  const pockets = carried.map((r) => ({ showId: r.showId, start: amount(r.startCash), counted: amount(r.endCash) }));
  // The newest upload for each year.
  const byYear = new Map<string, { data: BooksData; fileName: string; uploadedAt: Date }>();
  for (const s of stored) {
    const data = s.data as unknown as BooksData;
    if (!byYear.has(data.year)) byYear.set(data.year, { data, fileName: s.fileName, uploadedAt: s.createdAt });
  }
  const dates = [...ledger.cards.map((c) => c.dateAcquired), ...ledger.disposals.map((d) => d.date), ...edits.added.map((l) => l.month)];
  const years = Array.from(new Set([...Array.from(byYear.keys()), ...dates.filter((d): d is string => !!d).map((d) => d.slice(0, 4))])).sort().reverse();
  const now = todayYmd().slice(0, 4);
  const year = want && years.includes(want) ? want : years.includes(now) ? now : years[0] ?? now;
  const budget = byYear.get(year);
  const raw = withEdits(yearLines(year, budget?.data ?? null, edits.added, ledger, pockets), edits.groups);
  const names = nameLines(raw, ledger);
  const lines = raw.map((l) => (names.has(l.key) ? { ...l, card: names.get(l.key) } : l)).sort((x, y) => x.month.localeCompare(y.month) || (x.date ?? '').localeCompare(y.date ?? '') || x.row - y.row);
  const { shows: written, looseTables } = showBooks(lines);
  const through = budget?.data.lastMonth ?? '';
  const shows = [...appShows(ledger, pockets, written, (d) => d.startsWith(year) && d.slice(0, 7) > through), ...written].sort((x, y) => y.month.localeCompare(x.month));
  const months = Array.from(new Set(lines.map((l) => l.month))).sort();
  return {
    source: budget ? { fileName: budget.fileName, uploadedAt: budget.uploadedAt, lastMonth: budget.data.lastMonth } : null,
    years, year, lines, totals: totals(lines), ...spentAndSold(lines),
    months: months.map((month) => ({ month, ...spentAndSold(lines.filter((l) => l.month === month)) })),
    shows: showReview(ledger, shows.map(s => ({ ...s, cards: showCards(s, ledger) })),
      files.flatMap(f => f.kind === 'sold' ? f.rows : [])), looseTables,
    backwards: lines.filter((l) => looksBackwards(l) && !edits.groups[l.key]).map((l) => l.key), notInBudget: lines.filter((l) => l.from && l.group !== 'skip').length,
  };
}

export async function setGroup(userId: string, keys: string[], to: Edit | 'reset') {
  await changeEdits(userId, (e) => { for (const k of keys) { if (to === 'reset') delete e.groups[k]; else e.groups[k] = to; } });
}

export interface NewLine { date: Ymd; what: string; notes: string; account: string; amount: number; way: 'in' | 'out'; group: Group }
/** A cost the budget doesn't cover goes in Expenses, so profit and undo see it too. Everything else is a money line. */
export async function addLine(ctx: Ctx, l: NewLine) {
  const month = l.date.slice(0, 7);
  const budget = await prisma.sheetImport.findFirst({ where: { userId: ctx.userId, kind: 'books', data: { path: ['year'], equals: l.date.slice(0, 4) } }, orderBy: { id: 'desc' } });
  const covered = !!budget && month <= (budget.data as unknown as BooksData).lastMonth;
  if (l.way === 'out' && l.group !== 'cards' && COSTS.includes(l.group) && !covered) {
    await addExpense(ctx, { description: [l.what, l.notes].filter(Boolean).join(', '), amount: l.amount, category: l.group, date: l.date, paymentMethod: l.account || null });
    return { savedAs: 'expense' as const };
  }
  const line: BookLine = { key: `app|${randomUUID()}`, row: 1_000_000, month, date: l.date, what: l.what, notes: l.notes, account: l.account, filedUnder: ['cards', 'float', 'sales', 'refunds'].includes(l.group) ? 'Sports Cards' : 'Hobbies', amount: round2(l.amount), way: l.way, group: l.group, from: 'added' };
  await changeEdits(ctx.userId, (e) => { e.added.push(line); });
  return { savedAs: 'line' as const };
}

export async function removeLine(userId: string, key: string) {
  let found = false;
  await changeEdits(userId, (e) => { found = e.added.some((l) => l.key === key); e.added = e.added.filter((l) => l.key !== key); delete e.groups[key]; });
  if (!found) throw new LedgerError('Only lines entered in the app can be removed here', 404);
}

/** Everything for the year in one workbook: totals, each line, and the cards the app knows by name. */
export async function booksWorkbook(userId: string, want?: string): Promise<{ name: string; bytes: Buffer }> {
  const ledger = await loadLedger(prisma, userId);
  const b = await readBooks(userId, want, ledger);
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const shows = new Map(ledger.shows.map((s) => [s.id, s.name]));
  const wb = XLSX.utils.book_new();
  const add = (name: string, rows: (string | number)[][], widths: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add('Summary', [
    [`Sports cards, ${b.year}`], [b.source ? `${b.source.fileName} through ${b.source.lastMonth}, then the app` : 'From the app'], [],
    ['Group', 'Lines', 'Paid out', 'Came in'], ...b.totals.filter((t) => t.group !== 'skip').map((t) => [t.label, t.n, t.out, t.in]), [],
    ['Spent, less refunds', '', b.spent], ['Sold', '', '', b.sold], [],
    ...(b.notInBudget ? [['Lines marked App come from Card Ladder, where a trade is logged as a sale and a buy. Both sides include those trades; the difference is right.']] : []),
    ['Cash taken to shows isn\'t a cost: it came home or turned into cards.'],
    ['"Cards bought" and "Cards sold" list the cards the app knows by name. They overlap with "Every line", so don\'t add the tabs together.'],
  ], [44, 10, 14, 14]);
  add('Every line', [
    ['Month', 'Date', 'What', 'Notes', 'Card', 'Group', 'Paid with', 'Paid out', 'Came in', 'Where it comes from'],
    ...b.lines.filter((l) => l.group !== 'skip').map((l) => [l.month, l.date ?? '', l.what, l.notes, l.card?.cardName ?? '', GROUPS[l.group], l.account, l.way === 'out' ? l.amount : '', l.way === 'in' ? l.amount : '', l.from ? 'App' : `Budget, ${l.filedUnder}`]),
  ], [9, 11, 34, 30, 60, 26, 14, 11, 11, 22]);
  add('By show', [
    ['Month', 'Show', 'Cash taken', 'Cash back', 'Venmo, Zelle, PayPal', 'Cards bought', 'Table', 'Made'],
    ...b.shows.map((s) => [s.month, s.name, s.brought, s.cashBack, s.appBack, s.bought, s.table, s.made]),
  ], [9, 28, 12, 12, 20, 13, 10, 12]);
  add('Cards bought', [
    ['Card #', 'Date', 'Card', 'Qty', 'Cost', 'Where', 'PC or Business', 'Got it in a trade'],
    ...ledger.cards.filter((c) => c.dateAcquired?.startsWith(b.year)).sort((x, y) => x.dateAcquired!.localeCompare(y.dateAcquired!))
      .map((c) => [c.id, c.dateAcquired!, c.cardName, c.quantity, c.costBasis, (c.showId && shows.get(c.showId)) || c.source || '', c.collection === 'PC' ? 'PC' : 'Business', c.acquisitionType === 'TRADE_IN' || c.receivedInTradeId ? 'Yes' : '']),
  ], [8, 11, 70, 5, 11, 22, 14, 16]);
  add('Cards sold', [
    ['Card #', 'Date', 'Card', 'Sale or trade', 'Went for', 'Cash part', 'Cost', 'Profit', 'Where', 'Sales tax collected', 'PC or Business'],
    ...ledger.disposals.filter((d) => d.date.startsWith(b.year)).sort((x, y) => x.date.localeCompare(y.date)).map((d) => {
      const c = cards.get(d.cardId);
      return [d.cardId, d.date, c?.cardName ?? '', d.type === 'SALE' ? 'Sale' : 'Trade', d.proceeds, d.type === 'SALE' ? d.proceeds : d.cashReceived ?? 0, d.costBasis, d.realizedPl, (d.showId && shows.get(d.showId)) || d.venue || '', d.salesTax ?? '', c?.collection === 'PC' ? 'PC' : 'Business'];
    }),
  ], [8, 11, 70, 13, 11, 11, 11, 11, 22, 18, 14]);
  return { name: `sports-cards-${b.year}.xlsx`, bytes: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer };
}

/** What the budget doesn't have yet, in its own columns, ready to paste under the last row. */
export async function budgetRows(userId: string, want?: string): Promise<{ header: readonly string[]; rows: (string | number)[][] }> {
  const b = await readBooks(userId, want);
  return { header: BUDGET_COLUMNS, rows: b.lines.filter((l) => l.from && l.group !== 'skip').map(budgetRow) };
}
