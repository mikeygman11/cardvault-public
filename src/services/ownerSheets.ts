import * as XLSX from 'xlsx';
import { prisma } from '@/lib/prisma';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { netSpend, tradesLoggedAsBuys, type NetSpend } from '@/lib/ledger/metrics';
import { appLines, parseBooks, spentAndSold } from '@/lib/ledger/cardBooks';
import { parseBudget, parseLots, reconcileBudget, type BudgetData, type LotsData, type NetCostRow } from '@/lib/ledger/ownerSheets';
import { round2, type Ledger, type Ymd } from '@/lib/ledger/types';
import { LedgerError } from './ledgerService';

/** Store and read the owner's Lots and Budget spreadsheets. Uploading again replaces what's shown; old copies are kept. */

export type SheetKind = 'lots' | 'budget' | 'books';

export async function importSheet(userId: string, fileName: string, bytes: Buffer): Promise<{ kind: SheetKind; fileName: string }> {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { cellFormula: true });
  } catch {
    throw new LedgerError(`${fileName} isn't an Excel file I can open`);
  }
  const problems: string[] = [];
  // The master budget: only its card lines are kept.
  const books = () => { const w = XLSX.read(bytes, { cellDates: true }); return parseBooks(w, (name) => XLSX.utils.sheet_to_json(w.Sheets[name], { defval: null })); };
  for (const [kind, parse] of [['lots', parseLots], ['budget', parseBudget], ['books', books]] as const) {
    try {
      const data = parse(wb);
      await prisma.sheetImport.create({ data: { userId, kind, fileName, data: data as unknown as object } });
      return { kind, fileName };
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new LedgerError(`${fileName} isn't one of your card sheets. I looked for a Lots sheet, a card purchases sheet with "Net cards", and a budget with a "Transactions" sheet. ${problems[2] ?? ''}`.trim());
}

interface Stored<T> { fileName: string; uploadedAt: Date; data: T }
async function latest<T>(userId: string, kind: SheetKind): Promise<Stored<T> | null> {
  const r = await prisma.sheetImport.findFirst({ where: { userId, kind }, orderBy: { id: 'desc' } });
  return r && { fileName: r.fileName, uploadedAt: r.createdAt, data: r.data as unknown as T };
}
export const latestLots = (userId: string) => latest<LotsData>(userId, 'lots');

export interface NetCost {
  lots: Stored<LotsData> | null;
  budget: Stored<BudgetData> | null;
  app: NetSpend;
  cardsWorth: number;
  rows: NetCostRow[];
  trades: ReturnType<typeof tradesLoggedAsBuys>;
  /** The one answer to "how much of my money is in cards". Null until the card purchases sheet is uploaded. */
  total: { spent: number; sold: number; net: number; asOf: Ymd; since: { spent: number; sold: number } } | null;
}

export async function netCost(userId: string, given?: Ledger): Promise<NetCost> {
  const [lots, budget, ledger] = await Promise.all([latestLots(userId), latest<BudgetData>(userId, 'budget'), given ?? loadLedger(prisma, userId)]);
  const app = netSpend(ledger);
  const value = ledger.cards.filter((c) => c.status === 'HOLDING').reduce((s, c) => s + (c.currentValue ?? 0), 0);
  let total: NetCost['total'] = null;
  if (budget) {
    // The sheet through the day it was uploaded, then what the app saw after.
    const asOf = budget.uploadedAt.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const today = todayYmd();
    const since = spentAndSold(appLines(ledger, (d) => d > asOf && d <= today));
    const t = budget.data.totals;
    total = { spent: round2(t.bought + t.supplies + t.other - budget.data.countedTwice + since.spent), sold: round2(-t.sales + since.sold), net: round2(budget.data.correctedNet + since.spent - since.sold), asOf, since };
  }
  return { lots, budget, app, cardsWorth: round2(value), rows: budget ? reconcileBudget(budget.data, app) : [], trades: tradesLoggedAsBuys(ledger), total };
}
