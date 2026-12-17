import type { Prisma, PrismaClient } from '@prisma/client';
import type { Ledger, LedgerCard, LedgerDisposal, LedgerExpense, LedgerShow, LedgerTrade, Ymd } from './types';

/**
 * Prisma <-> Ledger mapping. Takes the client as a parameter (no `@/` alias)
 * so scripts run under plain ts-node can use it too.
 */
export type Db = PrismaClient | Prisma.TransactionClient;

type Dec = Prisma.Decimal | number | string;
const n = (v: Dec): number => Number(v);
const nn = (v: Dec | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

/** @db.Date columns come back as UTC midnight. */
export const toYmd = (d: Date): Ymd => d.toISOString().slice(0, 10);
export const ymdOrNull = (d: Date | null | undefined): Ymd | null => (d ? toYmd(d) : null);
export const fromYmd = (s: Ymd): Date => new Date(`${s}T00:00:00.000Z`);
export const todayYmd = (): Ymd => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

export function cardFromRow(r: Prisma.InventoryCardGetPayload<object>): LedgerCard {
  return {
    id: r.id,
    cardName: r.cardName,
    subject: r.subject,
    year: r.year,
    setName: r.setName,
    variation: r.variation,
    number: r.number,
    category: r.category,
    condition: r.condition,
    quantity: r.quantity,
    dateAcquired: ymdOrNull(r.dateAcquired),
    acquisitionType: r.acquisitionType,
    costBasis: n(r.costBasis),
    currentValue: nn(r.currentValue),
    gradedCert: r.gradedCert,
    population: r.population,
    source: r.source,
    status: r.status,
    collection: r.collection,
    location: r.location,
    paymentMethod: r.paymentMethod,
    notes: r.notes,
    lotId: r.lotId,
    showId: r.showId,
    receivedInTradeId: r.receivedInTradeId,
  };
}

export function disposalFromRow(r: Prisma.DisposalGetPayload<object>): LedgerDisposal {
  return {
    id: r.id,
    cardId: r.cardId,
    date: toYmd(r.date),
    type: r.type,
    proceeds: n(r.proceeds),
    costBasis: n(r.costBasis),
    realizedPl: n(r.realizedPl),
    counterparty: r.counterparty,
    venue: r.venue,
    paymentMethod: r.paymentMethod,
    salesTax: nn(r.salesTax),
    taxRemittedBy: r.taxRemittedBy,
    cashPaid: nn(r.cashPaid),
    cashReceived: nn(r.cashReceived),
    notes: r.notes,
    showId: r.showId,
    tradeId: r.tradeId,
  };
}

export function expenseFromRow(r: Prisma.ExpenseGetPayload<object>): LedgerExpense {
  return {
    id: r.id,
    date: toYmd(r.date),
    category: r.category,
    description: r.description,
    amount: n(r.amount),
    paymentMethod: r.paymentMethod,
    showId: r.showId,
  };
}

export function tradeFromRow(r: Prisma.TradeGetPayload<object>): LedgerTrade {
  return { id: r.id, date: toYmd(r.date), counterparty: r.counterparty, notes: r.notes };
}

export function showFromRow(r: Prisma.ShowGetPayload<object>): LedgerShow {
  return { id: r.id, name: r.name, startDate: toYmd(r.startDate), endDate: toYmd(r.endDate) };
}

/** Whole ledger for one user. A few thousand rows — fine to aggregate in memory. */
export async function loadLedger(db: Db, userId: string): Promise<Ledger> {
  const [cards, disposals, expenses, shows, trades] = await Promise.all([
    db.inventoryCard.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
    db.disposal.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
    db.expense.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
    db.show.findMany({ where: { userId }, orderBy: { startDate: 'asc' } }),
    db.trade.findMany({ where: { userId }, orderBy: [{ date: 'asc' }, { id: 'asc' }] }),
  ]);
  return {
    cards: cards.map(cardFromRow),
    disposals: disposals.map(disposalFromRow),
    expenses: expenses.map(expenseFromRow),
    shows: shows.map(showFromRow),
    trades: trades.map(tradeFromRow),
  };
}

/** Ledger fields → Prisma create/update data (dates and nulls normalized). */
export function cardData(c: Omit<LedgerCard, 'id'>) {
  return {
    cardName: c.cardName,
    subject: c.subject,
    year: c.year,
    setName: c.setName,
    variation: c.variation,
    number: c.number,
    category: c.category,
    condition: c.condition,
    quantity: c.quantity,
    dateAcquired: c.dateAcquired ? fromYmd(c.dateAcquired) : null,
    acquisitionType: c.acquisitionType,
    costBasis: c.costBasis,
    currentValue: c.currentValue,
    gradedCert: c.gradedCert,
    population: c.population,
    source: c.source,
    status: c.status,
    collection: c.collection,
    location: c.location,
    paymentMethod: c.paymentMethod,
    notes: c.notes,
    lotId: c.lotId,
    showId: c.showId,
  };
}

export function disposalData(d: Omit<LedgerDisposal, 'id'>) {
  return {
    cardId: d.cardId,
    date: fromYmd(d.date),
    type: d.type,
    proceeds: d.proceeds,
    costBasis: d.costBasis,
    realizedPl: d.realizedPl,
    counterparty: d.counterparty,
    venue: d.venue,
    paymentMethod: d.paymentMethod,
    salesTax: d.salesTax,
    taxRemittedBy: d.taxRemittedBy,
    cashPaid: d.cashPaid,
    cashReceived: d.cashReceived,
    notes: d.notes,
    showId: d.showId,
  };
}

export function expenseData(e: Omit<LedgerExpense, 'id'>) {
  return {
    date: fromYmd(e.date),
    category: e.category,
    description: e.description,
    amount: e.amount,
    paymentMethod: e.paymentMethod,
    showId: e.showId,
  };
}
