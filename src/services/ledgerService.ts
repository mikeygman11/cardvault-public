import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { inferTaxRemitter } from '@/lib/ledger/constants';
import { fromYmd, todayYmd, toYmd, type Db } from '@/lib/ledger/db';
import { allocateLot, applyDisposalMoneyEdit, tradeProceeds, type LotLine, paidHowPatch, type PaidHow } from '@/lib/ledger/rules';
import { matchShow } from '@/lib/ledger/shows';
import { allocate } from '@/lib/ledger/tradeBuilder';
import { tradeRevision } from '@/lib/ledger/tradeRemoval';
import type { RemoveTradeInput } from '@/lib/ledger/schemas';
import { round2 } from '@/lib/ledger/types';
import type { AcquisitionType, Collection, DisposalType, TaxRemitter, Ymd } from '@/lib/ledger/types';
import { syncLedgerToSheet } from './googleSheets';

/**
 * Every write to the collection ledger goes through here, so each one:
 *  - runs in a transaction,
 *  - keeps Disposal.realizedPl = proceeds − costBasis (and a sold card's
 *    disposal cost in step with the card),
 *  - writes ActivityLog rows (before/after snapshots, grouped by batchId)
 *    that power the Activity page and undo,
 *  - refreshes today's ValueSnapshot and the Google Sheet afterwards.
 */

export type Source = 'web' | 'discord' | 'reconcile' | 'service' | 'sheet';
export interface Ctx {
  userId: string;
  source: Source;
}

export class LedgerError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Entity = 'InventoryCard' | 'Disposal' | 'Expense' | 'Show' | 'Trade';
type Tx = Prisma.TransactionClient;

const snap = (row: unknown) => (row === null || row === undefined ? Prisma.JsonNull : JSON.parse(JSON.stringify(row)));

export class Batch {
  readonly id = randomUUID();
  constructor(private tx: Tx, private ctx: Ctx) {}
  async log(entity: Entity, entityId: number, action: 'create' | 'update' | 'delete' | 'undo', before: unknown, after: unknown, summary: string) {
    await this.tx.activityLog.create({
      data: {
        userId: this.ctx.userId, entity, entityId, action, source: this.ctx.source, summary, batchId: this.id,
        before: snap(before), after: snap(after),
      },
    });
  }
}

/** Run `fn` in one transaction with one undoable activity batch, then refresh snapshot + Sheet. */
export async function write<T>(
  ctx: Ctx,
  fn: (tx: Tx, batch: Batch) => Promise<T>,
  opts: { afterWrite?: boolean } = {}
): Promise<T> {
  // Full Card Ladder exports can include thousands of audited writes in one transaction.
  const timeout = ctx.source === 'reconcile' ? 260_000 : 60_000;
  const result = await prisma.$transaction(async (tx) => fn(tx, new Batch(tx, ctx)), { timeout });
  // The Sheet sync applies Sheet edits with afterWrite off, or it would re-trigger itself.
  if (opts.afterWrite !== false) await afterWrite(ctx.userId);
  return result;
}

export async function afterWrite(userId: string) {
  await recordValueSnapshot(prisma, userId);
  await syncLedgerToSheet(userId);
}

/** Upsert today's per-collection holdings totals (the last write of the day wins). */
export async function recordValueSnapshot(db: Db, userId: string, date: Ymd = todayYmd()) {
  const groups = await db.inventoryCard.groupBy({
    by: ['collection'],
    where: { userId, status: 'HOLDING' },
    _count: { _all: true },
    _sum: { costBasis: true, currentValue: true },
  });
  for (const collection of ['PC', 'BUSINESS'] as const) {
    const g = groups.find((x) => x.collection === collection);
    const data = {
      holdingsCount: g?._count._all ?? 0,
      costBasis: g?._sum.costBasis ?? 0,
      marketValue: g?._sum.currentValue ?? 0,
    };
    await db.valueSnapshot.upsert({
      where: { userId_date_collection: { userId, date: fromYmd(date), collection } },
      create: { userId, date: fromYmd(date), collection, ...data },
      update: data,
    });
  }
}

async function ownedCard(tx: Tx, userId: string, id: number) {
  const card = await tx.inventoryCard.findFirst({ where: { id, userId }, include: { disposal: true } });
  if (!card) throw new LedgerError(`No card #${id}`, 404);
  return card;
}

async function showForRow(tx: Tx, userId: string, date: Ymd | null, text: string | null | undefined) {
  const shows = await tx.show.findMany({ where: { userId } });
  return matchShow(
    shows.map((s) => ({ id: s.id, name: s.name, startDate: toYmd(s.startDate), endDate: toYmd(s.endDate) })),
    date,
    text ?? null
  ).showId;
}

const label = (c: { id: number; cardName: string }) => `#${c.id} ${c.cardName}`;
const money = (n: number) => `$${n.toFixed(2)}`;

// ─── Acquire ──────────────────────────────────────────────────────────────

export interface BuyInput {
  cardName: string;
  subject?: string | null;
  year?: string | null;
  setName?: string | null;
  variation?: string | null;
  number?: string | null;
  category?: string | null;
  condition?: string | null;
  gradedCert?: string | null;
  population?: string | null;
  quantity?: number;
  price: number; // total paid for the whole lot
  currentValue?: number | null;
  date?: Ymd;
  source?: string | null; // where you bought it (show name, eBay, ...)
  paymentMethod?: string | null;
  collection?: Collection;
  location?: string | null;
  notes?: string | null;
  showId?: number | null;
  acquisitionType?: AcquisitionType;
}

export async function createCard(
  tx: Tx,
  batch: Batch,
  userId: string,
  i: BuyInput,
  extra: { lotId?: string; status?: 'HOLDING' | 'SOLD' | 'TRADED'; receivedInTradeId?: number } = {}
) {
  const date = i.date ?? todayYmd();
  const acquisitionType = i.acquisitionType ?? 'PURCHASE';
  const showId =
    i.showId !== undefined ? i.showId : acquisitionType === 'PURCHASE' ? await showForRow(tx, userId, date, i.source) : null;
  const card = await tx.inventoryCard.create({
    data: {
      userId,
      cardName: i.cardName.trim(),
      subject: i.subject ?? null,
      year: i.year ?? null,
      setName: i.setName ?? null,
      variation: i.variation ?? null,
      number: i.number ?? null,
      category: i.category ?? null,
      condition: i.condition ?? null,
      gradedCert: i.gradedCert ?? null,
      population: i.population ?? null,
      quantity: i.quantity ?? 1,
      status: extra.status ?? 'HOLDING',
      costBasis: round2(i.price),
      currentValue: i.currentValue ?? null,
      dateAcquired: fromYmd(date),
      acquisitionType,
      source: i.source ?? null,
      paymentMethod: i.paymentMethod ?? null,
      collection: i.collection ?? 'BUSINESS',
      location: i.location ?? null,
      notes: i.notes ?? null,
      lotId: extra.lotId ?? null,
      receivedInTradeId: extra.receivedInTradeId ?? null,
      showId,
    },
  });
  await batch.log('InventoryCard', card.id, 'create', null, card, `Added ${label(card)} at ${money(i.price)}`);
  return card;
}

export function buy(ctx: Ctx, input: BuyInput) {
  return write(ctx, (tx, batch) => createCard(tx, batch, ctx.userId, input));
}

export interface BuyLotInput extends Omit<BuyInput, 'cardName' | 'price' | 'quantity'> {
  total: number;
  allocation: 'EVEN' | 'WEIGHTED';
  lines: LotLine[];
}

export function buyLot(ctx: Ctx, input: BuyLotInput) {
  const parts = allocateLot(input.total, input.lines, input.allocation);
  const lotId = `LOT-${Date.now()}`;
  return write(ctx, async (tx, batch) => {
    const cards = [];
    for (const [i, line] of input.lines.entries()) {
      cards.push(
        await createCard(tx, batch, ctx.userId, { ...input, cardName: line.name, quantity: line.quantity, price: parts[i] }, { lotId })
      );
    }
    return { lotId, cards };
  });
}

// ─── Edit ─────────────────────────────────────────────────────────────────

export type CardPatch = Partial<Omit<BuyInput, 'price' | 'date' | 'showId'>> & {
  costBasis?: number;
  dateAcquired?: Ymd | null;
  showId?: number | null;
  photoUrl?: string | null;
};

export async function updateCardTx(tx: Tx, batch: Batch, userId: string, id: number, patch: CardPatch) {
  const before = await ownedCard(tx, userId, id);
  const { disposal, ...beforeRow } = before;
  const { dateAcquired, costBasis, ...rest } = patch;
  const after = await tx.inventoryCard.update({
    where: { id },
    data: {
      ...rest,
      ...(dateAcquired !== undefined && { dateAcquired: dateAcquired ? fromYmd(dateAcquired) : null }),
      ...(costBasis !== undefined && { costBasis: round2(costBasis) }),
    },
  });
  const changed = Object.keys(patch).join(', ');
  await batch.log('InventoryCard', id, 'update', beforeRow, after, `Edited ${label(after)}: ${changed}`);

  // A sold card's disposal carries its cost; keep it (and P&L) in step.
  if (disposal && costBasis !== undefined && round2(costBasis) !== Number(disposal.costBasis)) {
    const m = applyDisposalMoneyEdit(moneyOf(disposal), { costBasis });
    const d = await tx.disposal.update({ where: { id: disposal.id }, data: { costBasis: m.costBasis, realizedPl: m.realizedPl } });
    await batch.log('Disposal', d.id, 'update', disposal, d, `Recomputed P&L for ${label(after)} after cost change`);
  }
  return after;
}

export function updateCard(ctx: Ctx, id: number, patch: CardPatch) {
  return write(ctx, (tx, batch) => updateCardTx(tx, batch, ctx.userId, id, patch));
}

export function reprice(ctx: Ctx, id: number, value: number | null) {
  return updateCard(ctx, id, { currentValue: value === null ? null : round2(value) });
}

export function moveCollection(ctx: Ctx, ids: number[], collection: Collection) {
  return write(ctx, async (tx, batch) => {
    let moved = 0;
    for (const id of ids) {
      const { disposal: _d, ...before } = await ownedCard(tx, ctx.userId, id);
      if (before.collection === collection) continue;
      const after = await tx.inventoryCard.update({ where: { id }, data: { collection } });
      await batch.log('InventoryCard', id, 'update', before, after, `Moved ${label(after)} to ${collection === 'PC' ? 'PC' : 'Business'}`);
      moved += 1;
    }
    return { moved };
  });
}

export function deleteCard(ctx: Ctx, id: number) {
  return write(ctx, async (tx, batch) => {
    const card = await ownedCard(tx, ctx.userId, id);
    const { disposal, ...row } = card;
    if (disposal) {
      await tx.disposal.delete({ where: { id: disposal.id } });
      await batch.log('Disposal', disposal.id, 'delete', disposal, null, `Deleted sale record for ${label(card)}`);
    }
    await tx.inventoryCard.delete({ where: { id } });
    await batch.log('InventoryCard', id, 'delete', row, null, `Deleted ${label(card)}`);
    return { deleted: id };
  });
}

// ─── Dispose ──────────────────────────────────────────────────────────────

export interface SellInput {
  price: number;
  date?: Ymd;
  buyer?: string | null;
  venue?: string | null;
  paymentMethod?: string | null;
  salesTax?: number | null;
  taxRemittedBy?: TaxRemitter | null;
  notes?: string | null;
  showId?: number | null;
}

/**
 * Record a sale (or a trade, when type is TRADE and the caller handles the
 * received card) for a held card and mark it disposed. Shared by sell and
 * reconcile's "mark sold".
 */
export async function recordDisposal(
  tx: Tx,
  batch: Batch,
  userId: string,
  cardId: number,
  i: SellInput & { type?: DisposalType; tradeId?: number; cashPaid?: number | null; cashReceived?: number | null }
) {
  const card = await ownedCard(tx, userId, cardId);
  if (card.status !== 'HOLDING') throw new LedgerError(`${label(card)} is already ${card.status.toLowerCase()}`);
  const { disposal: _none, ...before } = card;
  const type = i.type ?? 'SALE';
  const date = i.date ?? todayYmd();
  const basis = Number(card.costBasis);
  const proceeds = round2(i.price);
  const d = await tx.disposal.create({
    data: {
      userId, cardId, date: fromYmd(date), type, proceeds, costBasis: basis,
      realizedPl: round2(proceeds - basis), counterparty: i.buyer ?? null, venue: i.venue ?? null,
      paymentMethod: i.paymentMethod ?? null, salesTax: i.salesTax ?? null,
      // card_pl: auto-guess the remitter from the venue only when tax was collected.
      taxRemittedBy: i.taxRemittedBy ?? (i.salesTax ? inferTaxRemitter(i.venue) : null),
      notes: i.notes ?? null,
      cashPaid: i.cashPaid || null,
      cashReceived: i.cashReceived || null,
      tradeId: type === 'TRADE' ? i.tradeId ?? null : null,
      showId: i.showId !== undefined ? i.showId : await showForRow(tx, userId, date, i.venue),
    },
  });
  if (type === 'TRADE' && i.tradeId == null) await attachNewTrade(tx, batch, userId, d);
  const after = await tx.inventoryCard.update({ where: { id: cardId }, data: { status: type === 'SALE' ? 'SOLD' : 'TRADED' } });
  const verb = type === 'SALE' ? 'Sold' : 'Traded';
  await batch.log('Disposal', d.id, 'create', null, d, `${verb} ${label(card)} for ${money(proceeds)} (P&L ${money(Number(d.realizedPl))})`);
  await batch.log('InventoryCard', cardId, 'update', before, after, `Marked ${label(card)} ${verb.toLowerCase()}`);
  return { disposal: d, card: after };
}

export function sell(ctx: Ctx, cardId: number, i: SellInput) {
  return write(ctx, (tx, batch) => recordDisposal(tx, batch, ctx.userId, cardId, i));
}

export interface TradeInput {
  receivedCard: string;
  receivedValue: number; // your FMV estimate of what you got
  cashPaid?: number;
  cashReceived?: number;
  date?: Ymd;
  counterparty?: string | null;
  venue?: string | null;
  paymentMethod?: string | null;
  salesTax?: number | null;
  notes?: string | null;
  showId?: number | null;
  receivedCollection?: Collection;
}

/** card_pl /trade: close out the card given up, open the received card at FMV basis. */
export function trade(ctx: Ctx, cardId: number, i: TradeInput) {
  return write(ctx, async (tx, batch) => {
    const card = await ownedCard(tx, ctx.userId, cardId);
    if (card.status !== 'HOLDING') throw new LedgerError(`${label(card)} is already ${card.status.toLowerCase()}`);
    const { disposal: _none, ...before } = card;
    const date = i.date ?? todayYmd();
    const basis = Number(card.costBasis);
    const proceeds = tradeProceeds(i.receivedValue, i.cashReceived ?? 0, i.cashPaid ?? 0);
    const showId = i.showId !== undefined ? i.showId : await showForRow(tx, ctx.userId, date, i.venue);
    const d = await tx.disposal.create({
      data: {
        userId: ctx.userId, cardId, date: fromYmd(date), type: 'TRADE', proceeds, costBasis: basis,
        realizedPl: round2(proceeds - basis), counterparty: i.counterparty ?? null, venue: i.venue ?? null,
        paymentMethod: i.paymentMethod ?? null, salesTax: i.salesTax ?? null, taxRemittedBy: i.salesTax ? 'ME' : null,
        cashPaid: i.cashPaid || null, cashReceived: i.cashReceived || null, notes: i.notes ?? null, showId,
      },
    });
    const after = await tx.inventoryCard.update({ where: { id: cardId }, data: { status: 'TRADED' } });
    await batch.log('Disposal', d.id, 'create', null, d, `Traded ${label(card)} for ${i.receivedCard} (P&L ${money(Number(d.realizedPl))})`);
    await batch.log('InventoryCard', cardId, 'update', before, after, `Marked ${label(card)} traded`);
    const tradeRow = await attachNewTrade(tx, batch, ctx.userId, d);
    const received = await createCard(tx, batch, ctx.userId, {
      cardName: i.receivedCard,
      price: i.receivedValue,
      date,
      source: `trade w/ ${i.counterparty || 'unknown'}`,
      paymentMethod: i.paymentMethod,
      notes: i.notes,
      acquisitionType: 'TRADE_IN',
      collection: i.receivedCollection ?? card.collection,
      showId,
    }, { receivedInTradeId: tradeRow.id });
    return { disposal: d, card: after, received, tradeId: tradeRow.id };
  });
}

// ─── Trades (the cash view's grouping of what you gave and got) ───────────

/** Give a TRADE disposal its own Trade record (and log it). */
export async function attachNewTrade(tx: Tx, batch: Batch, userId: string, d: { id: number; date: Date; counterparty: string | null }) {
  const t = await tx.trade.create({ data: { userId, date: d.date, counterparty: d.counterparty } });
  await batch.log('Trade', t.id, 'create', null, t, `Started trade #${t.id}`);
  const before = await tx.disposal.findUniqueOrThrow({ where: { id: d.id } });
  const after = await tx.disposal.update({ where: { id: d.id }, data: { tradeId: t.id } });
  await batch.log('Disposal', d.id, 'update', before, after, `Linked sale/trade #${d.id} to trade #${t.id}`);
  return t;
}

async function ownedTrade(tx: Tx, userId: string, id: number) {
  const t = await tx.trade.findFirst({ where: { id, userId } });
  if (!t) throw new LedgerError(`No trade #${id}`, 404);
  return t;
}

/**
 * Link cards you received to a trade (or unlink with tradeId null). Linked
 * cards are marked "received in a trade", so they stop counting as cash spend.
 */
export function linkReceivedCards(ctx: Ctx, tradeId: number | null, cardIds: number[]) {
  return write(ctx, (tx, batch) => linkReceivedTx(tx, batch, ctx.userId, tradeId, cardIds));
}

export async function linkReceivedTx(tx: Tx, batch: Batch, userId: string, tradeId: number | null, cardIds: number[]) {
  if (tradeId !== null) await ownedTrade(tx, userId, tradeId);
  for (const id of cardIds) {
    const { disposal, ...before } = await ownedCard(tx, userId, id);
    if (tradeId !== null && disposal?.tradeId === tradeId) throw new LedgerError(`#${id} was given up in this trade; it can't also be received in it`);
    const after = await tx.inventoryCard.update({
      where: { id },
      data: { receivedInTradeId: tradeId, acquisitionType: tradeId === null ? 'PURCHASE' : 'TRADE_IN' },
    });
    await batch.log('InventoryCard', id, 'update', before, after,
      tradeId === null ? `Unlinked ${label(after)} from trade #${before.receivedInTradeId}` : `Linked ${label(after)} as received in trade #${tradeId}`);
  }
  return { linked: cardIds.length };
}

/** Add cards you gave up (their TRADE disposals) to a trade, e.g. a 2-for-1. */
export function addGivenToTrade(ctx: Ctx, tradeId: number, disposalIds: number[]) {
  return write(ctx, async (tx, batch) => {
    await ownedTrade(tx, ctx.userId, tradeId);
    for (const id of disposalIds) {
      const { card, ...before } = await ownedDisposal(tx, ctx.userId, id);
      if (before.type !== 'TRADE') throw new LedgerError(`#${card.id} was a cash sale, not a trade. Reclassify it first.`);
      const after = await tx.disposal.update({ where: { id }, data: { tradeId } });
      await batch.log('Disposal', id, 'update', before, after, `Added ${label(card)} to trade #${tradeId} (given)`);
    }
    return { added: disposalIds.length };
  });
}

/** Merge trades into one: everything given and received moves to `targetId`. */
export function mergeTrades(ctx: Ctx, targetId: number, sourceIds: number[]) {
  return write(ctx, async (tx, batch) => {
    await ownedTrade(tx, ctx.userId, targetId);
    for (const sid of sourceIds.filter((x) => x !== targetId)) await mergeTradeTx(tx, batch, ctx.userId, targetId, sid);
    return { merged: sourceIds.length };
  });
}

async function mergeTradeTx(tx: Tx, batch: Batch, userId: string, targetId: number, sid: number) {
  const src = await ownedTrade(tx, userId, sid);
  // A chain (a card you got in one, you traded away in the other) is two deals, not one.
  const pair = [targetId, sid];
  const chained = await tx.disposal.findFirst({
    where: { userId, tradeId: { in: pair }, card: { receivedInTradeId: { in: pair } } },
    include: { card: true },
  });
  if (chained && chained.tradeId !== chained.card.receivedInTradeId) {
    throw new LedgerError(`Trades #${chained.card.receivedInTradeId} and #${chained.tradeId} are a chain: you got ${label(chained.card)} in one and traded it away in the other. Keep them as separate deals.`);
  }
  for (const d of await tx.disposal.findMany({ where: { tradeId: sid } })) {
    const after = await tx.disposal.update({ where: { id: d.id }, data: { tradeId: targetId } });
    await batch.log('Disposal', d.id, 'update', d, after, `Moved sale/trade #${d.id} into trade #${targetId}`);
  }
  for (const c of await tx.inventoryCard.findMany({ where: { receivedInTradeId: sid } })) {
    const after = await tx.inventoryCard.update({ where: { id: c.id }, data: { receivedInTradeId: targetId } });
    await batch.log('InventoryCard', c.id, 'update', c, after, `Moved ${label(c)} into trade #${targetId}`);
  }
  await tx.trade.delete({ where: { id: sid } });
  await batch.log('Trade', sid, 'delete', src, null, `Merged trade #${sid} into #${targetId}`);
}

export interface BuildTradeInput {
  /** Add to this trade; omit to start a new one. */
  tradeId?: number | null;
  date?: Ymd;
  counterparty?: string | null;
  notes?: string | null;
  /** Cards you gave: ones you still hold, or ones already marked sold/traded. */
  given: number[];
  /** Cards you got that are already in your inventory (any status). */
  received: number[];
  /** Cards you got that aren't in your inventory yet. */
  newReceived?: { cardName: string; value: number; collection?: Collection }[];
  cashPaid?: number;
  cashReceived?: number;
  /** Where it happened and how the cash part was paid; for cards you still hold. */
  venue?: string | null;
  paymentMethod?: string | null;
  /**
   * What each card was worth in the trade, by card id. A card you gave:
   * "traded out at" (its sale value in the trade). A card you got: "traded in
   * at" (becomes its cost). Cards already in the trade are updated when the
   * value differs; held cards you gave without one share what you got.
   */
  values?: Record<string, number>;
}

/**
 * Trade builder: "I gave this card and $100 for these 4 cards". One undoable
 * batch. Cards you gave that you still hold get a TRADE disposal priced so
 * the trade's cards-given value equals the value of what you got (the tax
 * view); cards already marked sold/traded are pulled into this trade (a sale
 * becomes a trade; another trade they were in is merged in).
 */
export function buildTrade(ctx: Ctx, i: BuildTradeInput) {
  return write(ctx, async (tx, batch) => {
    const userId = ctx.userId;
    const newReceived = (i.newReceived ?? []).filter((n) => n.cardName.trim());
    const both = i.given.find((id) => i.received.includes(id));
    if (both !== undefined) throw new LedgerError(`#${both} can't be both a card you gave and one you got`);
    if (!i.tradeId && i.given.length === 0) throw new LedgerError('Pick at least one card you gave');
    const values = new Map(Object.entries(i.values ?? {}).map(([k, v]) => [Number(k), round2(v)]));
    if (i.given.length + i.received.length + newReceived.length === 0 && !i.cashPaid && !i.cashReceived && values.size === 0) throw new LedgerError('Nothing to add');
    const date = i.date ?? todayYmd();
    const cashPaid = round2(i.cashPaid ?? 0);
    const cashReceived = round2(i.cashReceived ?? 0);

    let trade = i.tradeId ? await ownedTrade(tx, userId, i.tradeId) : null;
    if (!trade) {
      trade = await tx.trade.create({ data: { userId, date: fromYmd(date), counterparty: i.counterparty || null, notes: i.notes || null } });
      await batch.log('Trade', trade.id, 'create', null, trade, `Started trade #${trade.id}${i.counterparty ? ` with ${i.counterparty}` : ''}`);
    } else if (i.counterparty !== undefined || i.notes !== undefined) {
      const after = await tx.trade.update({
        where: { id: trade.id },
        data: { ...(i.counterparty !== undefined && { counterparty: i.counterparty || null }), ...(i.notes !== undefined && { notes: i.notes || null }) },
      });
      await batch.log('Trade', trade.id, 'update', trade, after, `Edited trade #${trade.id}`);
      trade = after;
    }
    const tradeId = trade.id;

    // 1. Cards you gave. Already-gone ones join this trade now; held ones are priced in step 3.
    const toDispose: Awaited<ReturnType<typeof ownedCard>>[] = [];
    for (const id of i.given) {
      const card = await ownedCard(tx, userId, id);
      if (card.receivedInTradeId === tradeId) throw new LedgerError(`${label(card)} is one you got in this trade`);
      const d = card.disposal;
      if (!d) {
        toDispose.push(card);
        continue;
      }
      if (d.tradeId === tradeId) continue;
      if (d.tradeId != null) {
        await mergeTradeTx(tx, batch, userId, tradeId, d.tradeId);
        continue;
      }
      const after = await tx.disposal.update({ where: { id: d.id }, data: { type: 'TRADE', tradeId } });
      await batch.log('Disposal', d.id, 'update', d, after, `${d.type === 'SALE' ? 'Reclassified sale as trade and added' : 'Added'} ${label(card)} to trade #${tradeId} (given)`);
      if (card.status !== 'TRADED') {
        const { disposal: _d, ...before } = card;
        const cardAfter = await tx.inventoryCard.update({ where: { id: card.id }, data: { status: 'TRADED' } });
        await batch.log('InventoryCard', card.id, 'update', before, cardAfter, `Marked ${label(card)} traded`);
      }
    }

    // 2. Cards you got.
    const collection = toDispose[0]?.collection ?? 'BUSINESS';
    for (const n of newReceived) {
      await createCard(tx, batch, userId, {
        cardName: n.cardName, price: round2(n.value), currentValue: round2(n.value), date, acquisitionType: 'TRADE_IN',
        collection: n.collection ?? collection, source: `trade w/ ${i.counterparty || trade.counterparty || 'unknown'}`,
      }, { receivedInTradeId: tradeId });
    }
    const toLink: number[] = [];
    for (const id of i.received) {
      const card = await ownedCard(tx, userId, id);
      if (card.receivedInTradeId !== tradeId) toLink.push(id);
    }
    if (toLink.length) await linkReceivedTx(tx, batch, userId, tradeId, toLink);

    // 3. Values you marked: cards you got take them as their cost; a card you
    //    gave takes it as its sale price in the trade (cash is already in it:
    //    "traded out at $220" means you got $220 for it, however it was paid).
    for (const c of await tx.inventoryCard.findMany({ where: { userId, receivedInTradeId: tradeId } })) {
      const v = values.get(c.id);
      if (v !== undefined && v !== round2(Number(c.costBasis))) await updateCardTx(tx, batch, userId, c.id, { costBasis: v });
    }
    for (const d of await tx.disposal.findMany({ where: { userId, tradeId } })) {
      const v = values.get(d.cardId);
      if (v !== undefined && v !== round2(Number(d.proceeds))) await updateDisposalTx(tx, batch, userId, d.id, { proceeds: v });
    }

    // 4. Price the held cards you gave: the value you marked is the sale
    //    price; the rest share what's left of the value you got, net of cash.
    const received = await tx.inventoryCard.findMany({ where: { userId, receivedInTradeId: tradeId } });
    const receivedValue = round2(received.reduce((s, c) => s + Number(c.costBasis), 0));
    const existing = await tx.disposal.findMany({ where: { userId, tradeId }, orderBy: { id: 'asc' } });
    const existingFmv = round2(existing.reduce((s, d) => s + Number(d.proceeds) - Number(d.cashReceived ?? 0) + Number(d.cashPaid ?? 0), 0));
    if (toDispose.length) {
      // Value received attributed to each card ("fmv") = sale price − cash received + cash paid.
      const cashOf = (k: number) => (k === 0 ? { cashPaid, cashReceived } : { cashPaid: 0, cashReceived: 0 });
      const unpriced = toDispose.filter((c) => !values.has(c.id));
      const markedFmv = round2(toDispose.reduce((s, c, k) => (values.has(c.id) ? s + values.get(c.id)! - cashOf(k).cashReceived + cashOf(k).cashPaid : s), 0));
      const auto = allocate(round2(receivedValue - existingFmv - markedFmv), unpriced.map((c) => Number(c.currentValue ?? c.costBasis)));
      for (const [k, card] of toDispose.entries()) {
        const cash = cashOf(k);
        const price = values.get(card.id) ?? tradeProceeds(auto[unpriced.indexOf(card)], cash.cashReceived, cash.cashPaid);
        await recordDisposal(tx, batch, userId, card.id, {
          type: 'TRADE', tradeId, date, buyer: i.counterparty || trade.counterparty, notes: i.notes || null, price, ...cash,
          venue: i.venue ?? null, paymentMethod: i.paymentMethod ?? null,
        });
      }
    } else if (cashPaid || cashReceived) {
      const first = existing[0];
      if (!first) throw new LedgerError('Add a card you gave before adding cash');
      await updateDisposalTx(tx, batch, userId, first.id, {
        cashPaid: round2(Number(first.cashPaid ?? 0) + cashPaid) || null,
        cashReceived: round2(Number(first.cashReceived ?? 0) + cashReceived) || null,
      });
    }
    return { tradeId };
  });
}

/** Reverse a trade or remove one card. Delete the parent last so undo restores it first. */
export function removeTrade(ctx: Ctx, id: number, input: RemoveTradeInput) {
  return write(ctx, async (tx, batch) => {
    const { userId } = ctx;
    const { target, deleteReceived, revision } = input;
    // Serialize confirmations and prevent new links while removing this trade.
    await tx.$queryRaw`SELECT id FROM "Trade" WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`;
    const trade = await ownedTrade(tx, userId, id);
    await tx.$queryRaw`SELECT id FROM "Disposal" WHERE "tradeId" = ${id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "InventoryCard" WHERE "receivedInTradeId" = ${id} FOR UPDATE`;
    const given = await tx.disposal.findMany({ where: { tradeId: id }, orderBy: { id: 'asc' } });
    const received = await tx.inventoryCard.findMany({ where: { receivedInTradeId: id }, include: { disposal: true } });
    const current = tradeRevision({
      given: given.map(d => ({
        cardId: d.cardId, disposalId: d.id, cashPaid: Number(d.cashPaid), cashReceived: Number(d.cashReceived),
        tradeValue: Number(d.proceeds) - Number(d.cashReceived) + Number(d.cashPaid),
      })),
      received: received.map(c => ({ id: c.id, status: c.status, basis: Number(c.costBasis) })),
    });
    if (current !== revision || given.some(d => d.type !== 'TRADE' || d.userId !== userId) || received.some(c => c.userId !== userId)) {
      throw new LedgerError('This trade changed. Refresh and review it again.', 409);
    }
    const outgoing = given.filter(d => target === 'trade' || (target.side === 'given' && d.cardId === target.cardId));
    const incoming = received.filter(c => target === 'trade' || (target.side === 'received' && c.id === target.cardId));
    if (target !== 'trade' && outgoing.length + incoming.length !== 1) throw new LedgerError('Card is not in this trade', 409);
    if (deleteReceived.some(cardId => !incoming.some(c => c.id === cardId))) throw new LedgerError('Invalid received card');
    if (target !== 'trade' && outgoing.length === given.length && (outgoing.length || incoming.length === received.length)) {
      throw new LedgerError('Use Delete trade to remove the last card you gave.');
    }
    for (const { disposal, ...card } of incoming) {
      if (deleteReceived.includes(card.id)) {
        if (disposal || card.status !== 'HOLDING') throw new LedgerError('Keep cards already sold or traded again.', 409);
        await tx.inventoryCard.delete({ where: { id: card.id } });
        await batch.log('InventoryCard', card.id, 'delete', card, null, `Deleted ${label(card)} received in trade #${id}`);
      } else {
        // Keep the original basis and acquisition type. Unlinking must not invent a purchase.
        const after = await tx.inventoryCard.update({ where: { id: card.id }, data: { receivedInTradeId: null } });
        await batch.log('InventoryCard', card.id, 'update', card, after, `Kept ${label(card)} and removed link to trade #${id}`);
      }
    }
    for (const d of outgoing) {
      if (target !== 'trade' && (Number(d.cashPaid) || Number(d.cashReceived))) {
        const next = given.find(other => other.id !== d.id)!;
        await updateDisposalTx(tx, batch, userId, next.id, {
          cashPaid: round2(Number(next.cashPaid) + Number(d.cashPaid)) || null,
          cashReceived: round2(Number(next.cashReceived) + Number(d.cashReceived)) || null,
        });
      }
      await reverseDisposalTx(tx, batch, userId, d.id);
    }
    if (target === 'trade') {
      await tx.trade.delete({ where: { id } });
      await batch.log('Trade', id, 'delete', trade, null, `Deleted trade #${id}`);
    }
    return { deleted: target === 'trade', batchId: batch.id };
  });
}

export function updateTrade(ctx: Ctx, id: number, patch: { counterparty?: string | null; notes?: string | null }) {
  return write(ctx, async (tx, batch) => {
    const before = await ownedTrade(tx, ctx.userId, id);
    const after = await tx.trade.update({ where: { id }, data: patch });
    await batch.log('Trade', id, 'update', before, after, `Edited trade #${id}`);
    return after;
  });
}

/**
 * Received cards the one-time backfill script linked to trades by guessing
 * (same day, costs adding up). Only links made by the script (source
 * "service") that are still exactly as it left them; links the owner made in
 * the app are never touched.
 */
async function autoLinks(db: Tx | typeof prisma, userId: string) {
  const logs = await db.activityLog.findMany({
    where: { userId, source: 'service', entity: 'InventoryCard', action: 'update', undoneAt: null, summary: { startsWith: 'Linked ', contains: 'as received in trade #' } },
    orderBy: { id: 'asc' },
  });
  const out: { cardId: number; tradeId: number; before: { receivedInTradeId: number | null; acquisitionType: AcquisitionType } }[] = [];
  for (const log of logs) {
    const after = log.after as { receivedInTradeId?: number | null } | null;
    const before = log.before as { receivedInTradeId?: number | null; acquisitionType?: AcquisitionType } | null;
    if (!after?.receivedInTradeId || !before) continue;
    const card = await db.inventoryCard.findFirst({ where: { id: log.entityId, userId }, select: { receivedInTradeId: true } });
    if (card?.receivedInTradeId !== after.receivedInTradeId) continue; // relinked or unlinked since: the owner's call now
    out.push({ cardId: log.entityId, tradeId: after.receivedInTradeId, before: { receivedInTradeId: before.receivedInTradeId ?? null, acquisitionType: before.acquisitionType ?? 'TRADE_IN' } });
  }
  return out;
}

export async function countAutoLinks(userId: string) {
  const links = await autoLinks(prisma, userId);
  return { cards: links.length, trades: new Set(links.map((l) => l.tradeId)).size };
}

/** Remove every automatic link (one undoable batch); each card goes back to how it was before it was linked. */
export function clearAutoLinks(ctx: Ctx) {
  return write(ctx, async (tx, batch) => {
    const links = await autoLinks(tx, ctx.userId);
    for (const l of links) {
      const { disposal: _d, ...before } = await ownedCard(tx, ctx.userId, l.cardId);
      const after = await tx.inventoryCard.update({ where: { id: l.cardId }, data: l.before });
      await batch.log('InventoryCard', l.cardId, 'update', before, after, `Removed automatic link of ${label(after)} to trade #${l.tradeId}`);
    }
    return { unlinked: links.length };
  });
}

/** Every TRADE disposal without a trade gets its own (one-time backfill; safe to re-run). */
export function ensureTradesForDisposals(ctx: Ctx) {
  return write(ctx, async (tx, batch) => {
    const orphans = await tx.disposal.findMany({ where: { userId: ctx.userId, type: 'TRADE', tradeId: null }, orderBy: { id: 'asc' } });
    for (const d of orphans) await attachNewTrade(tx, batch, ctx.userId, d);
    return { created: orphans.length };
  }, { afterWrite: false });
}

const moneyOf = (d: { type: DisposalType; proceeds: Prisma.Decimal; costBasis: Prisma.Decimal; cashPaid: Prisma.Decimal | null; cashReceived: Prisma.Decimal | null }) => ({
  type: d.type,
  proceeds: Number(d.proceeds),
  costBasis: Number(d.costBasis),
  cashPaid: d.cashPaid === null ? null : Number(d.cashPaid),
  cashReceived: d.cashReceived === null ? null : Number(d.cashReceived),
});

export interface DisposalPatch {
  date?: Ymd;
  proceeds?: number;
  cashPaid?: number | null;
  cashReceived?: number | null;
  counterparty?: string | null;
  venue?: string | null;
  paymentMethod?: string | null;
  salesTax?: number | null;
  taxRemittedBy?: TaxRemitter | null;
  notes?: string | null;
  showId?: number | null;
  /** Reclassify sale ↔ trade. Card status follows; cash fields are kept. */
  type?: DisposalType;
}

async function ownedDisposal(tx: Tx, userId: string, id: number) {
  const d = await tx.disposal.findFirst({ where: { id, userId }, include: { card: true } });
  if (!d) throw new LedgerError(`No sale/trade #${id}`, 404);
  return d;
}

export function updateDisposal(ctx: Ctx, id: number, patch: DisposalPatch) {
  return write(ctx, (tx, batch) => updateDisposalTx(tx, batch, ctx.userId, id, patch));
}

/** Backfill: say how a group of cards was paid for, as one undoable step. Prices don't change. */
export function setPaidHow(ctx: Ctx, changes: { id: number; how: PaidHow; cash: number | null }[], opts: { afterWrite?: boolean } = {}) {
  return write(ctx, async (tx, batch) => {
    for (const c of changes) {
      const d = await ownedDisposal(tx, ctx.userId, c.id);
      let patch: DisposalPatch;
      try {
        patch = paidHowPatch(Number(d.proceeds), c.how, c.cash);
      } catch (e) {
        throw new LedgerError(`${label(d.card)}: ${e instanceof Error ? e.message : 'check the cash part'}`);
      }
      await updateDisposalTx(tx, batch, ctx.userId, c.id, patch);
    }
    return { saved: changes.length };
  }, opts);
}

export async function updateDisposalTx(tx: Tx, batch: Batch, userId: string, id: number, patch: DisposalPatch) {
  const { card, ...before } = await ownedDisposal(tx, userId, id);
  const type = patch.type ?? before.type;
  const m = applyDisposalMoneyEdit({ ...moneyOf(before), type }, {
    ...(patch.proceeds !== undefined && { proceeds: patch.proceeds }),
    ...(patch.cashPaid !== undefined && { cashPaid: patch.cashPaid }),
    ...(patch.cashReceived !== undefined && { cashReceived: patch.cashReceived }),
  });
  const { date, ...rest } = patch;
  // Setting a venue without an explicit remitter re-guesses it (card_pl /edit_sale venue behavior).
  const remitter =
    patch.taxRemittedBy !== undefined ? patch.taxRemittedBy : patch.venue !== undefined && before.salesTax ? inferTaxRemitter(patch.venue) : undefined;
  const after = await tx.disposal.update({
    where: { id },
    data: {
      ...rest,
      ...(date !== undefined && { date: fromYmd(date) }),
      ...(remitter !== undefined && { taxRemittedBy: remitter }),
      type,
      proceeds: m.proceeds,
      cashPaid: m.cashPaid,
      cashReceived: m.cashReceived,
      realizedPl: m.realizedPl,
    },
  });
  await batch.log('Disposal', id, 'update', before, after, `Edited sale/trade for ${label(card)}: ${Object.keys(patch).join(', ')}`);
  if (type !== before.type) {
    const status = type === 'SALE' ? 'SOLD' : 'TRADED';
    const c = await tx.inventoryCard.update({ where: { id: card.id }, data: { status } });
    await batch.log('InventoryCard', card.id, 'update', card, c, `Reclassified ${label(card)} as ${type === 'SALE' ? 'cash sale' : 'trade'}`);
    // A trade belongs to a Trade record; a cash sale doesn't.
    if (type === 'TRADE' && after.tradeId === null) await attachNewTrade(tx, batch, userId, after);
    if (type === 'SALE' && after.tradeId !== null) {
      const detached = await tx.disposal.update({ where: { id }, data: { tradeId: null } });
      await batch.log('Disposal', id, 'update', after, detached, `Removed sale #${id} from trade #${after.tradeId}`);
      // Don't leave an empty trade behind.
      const left = await tx.trade.findUnique({ where: { id: after.tradeId }, include: { _count: { select: { given: true, received: true } } } });
      if (left && left._count.given === 0 && left._count.received === 0) {
        const { _count, ...row } = left;
        await tx.trade.delete({ where: { id: row.id } });
        await batch.log('Trade', row.id, 'delete', row, null, `Removed empty trade #${row.id}`);
      }
      return detached;
    }
  }
  return after;
}

/** Undo a sale/trade entirely: delete the record and put the card back in inventory. */
export function reverseDisposal(ctx: Ctx, id: number) {
  return write(ctx, (tx, batch) => reverseDisposalTx(tx, batch, ctx.userId, id));
}

async function reverseDisposalTx(tx: Tx, batch: Batch, userId: string, id: number) {
  const { card, ...d } = await ownedDisposal(tx, userId, id);
  await tx.disposal.delete({ where: { id } });
  await batch.log('Disposal', id, 'delete', d, null, `Removed sale/trade of ${label(card)}`);
  const after = await tx.inventoryCard.update({ where: { id: card.id }, data: { status: 'HOLDING' } });
  await batch.log('InventoryCard', card.id, 'update', card, after, `Returned ${label(card)} to inventory`);
  return after;
}

// ─── Expenses & shows ─────────────────────────────────────────────────────

export interface ExpenseInput {
  description?: string | null;
  amount: number;
  category?: string;
  date?: Ymd;
  paymentMethod?: string | null;
  showId?: number | null;
}

export function addExpense(ctx: Ctx, i: ExpenseInput) {
  return write(ctx, async (tx, batch) => {
    const e = await tx.expense.create({
      data: {
        userId: ctx.userId, date: fromYmd(i.date ?? todayYmd()), amount: round2(i.amount), category: i.category || 'supplies',
        description: i.description ?? null, paymentMethod: i.paymentMethod ?? null,
        showId: i.showId !== undefined ? i.showId : await showForRow(tx, ctx.userId, null, i.description),
      },
    });
    await batch.log('Expense', e.id, 'create', null, e, `Expense ${money(i.amount)}: ${i.description ?? i.category ?? ''}`);
    return e;
  });
}

export function updateExpense(ctx: Ctx, id: number, patch: Partial<ExpenseInput>) {
  return write(ctx, async (tx, batch) => {
    const before = await tx.expense.findFirst({ where: { id, userId: ctx.userId } });
    if (!before) throw new LedgerError(`No expense #${id}`, 404);
    const { date, amount, ...rest } = patch;
    const after = await tx.expense.update({
      where: { id },
      data: { ...rest, ...(date !== undefined && { date: fromYmd(date) }), ...(amount !== undefined && { amount: round2(amount) }) },
    });
    await batch.log('Expense', id, 'update', before, after, `Edited expense #${id}`);
    return after;
  });
}

export function deleteExpense(ctx: Ctx, id: number) {
  return write(ctx, async (tx, batch) => {
    const before = await tx.expense.findFirst({ where: { id, userId: ctx.userId } });
    if (!before) throw new LedgerError(`No expense #${id}`, 404);
    await tx.expense.delete({ where: { id } });
    await batch.log('Expense', id, 'delete', before, null, `Deleted expense #${id} (${money(Number(before.amount))})`);
    return { deleted: id };
  });
}

export interface ShowInput {
  name: string;
  startDate: Ymd;
  endDate?: Ymd;
  /** Assign existing unassigned rows dated in this window to the new show. */
  claimRows?: boolean;
  /** Real money for the show, from your bank/budget (entered by hand). */
  cashIn?: number | null;
  cashOut?: number | null;
  cashNotes?: string | null;
}

/** Link sales (e.g. ones Card Ladder dated a day or two after the show) to a show. */
export function linkSalesToShow(ctx: Ctx, showId: number, disposalIds: number[]) {
  return write(ctx, async (tx, batch) => {
    const show = await tx.show.findFirst({ where: { id: showId, userId: ctx.userId } });
    if (!show) throw new LedgerError(`No show #${showId}`, 404);
    let linked = 0;
    for (const id of disposalIds) {
      linked += 1;
      await updateDisposalTx(tx, batch, ctx.userId, id, { showId });
    }
    return { linked, show: show.name };
  });
}

export function saveShow(ctx: Ctx, id: number | null, i: ShowInput) {
  return write(ctx, async (tx, batch) => {
    const data = {
      name: i.name.trim(),
      startDate: fromYmd(i.startDate),
      endDate: fromYmd(i.endDate ?? i.startDate),
      ...(i.cashIn !== undefined && { cashIn: i.cashIn === null ? null : round2(i.cashIn) }),
      ...(i.cashOut !== undefined && { cashOut: i.cashOut === null ? null : round2(i.cashOut) }),
      ...(i.cashNotes !== undefined && { cashNotes: i.cashNotes?.trim() || null }),
    };
    if (data.endDate < data.startDate) throw new LedgerError('End date is before start date');
    let show;
    if (id === null) {
      show = await tx.show.create({ data: { userId: ctx.userId, ...data } });
      await batch.log('Show', show.id, 'create', null, show, `Added show ${show.name}`);
    } else {
      const before = await tx.show.findFirst({ where: { id, userId: ctx.userId } });
      if (!before) throw new LedgerError(`No show #${id}`, 404);
      show = await tx.show.update({ where: { id }, data });
      await batch.log('Show', id, 'update', before, show, `Edited show ${show.name}`);
    }
    if (i.claimRows) {
      const window = { gte: data.startDate, lte: data.endDate };
      const disposals = await tx.disposal.findMany({ where: { userId: ctx.userId, showId: null, date: window } });
      for (const d of disposals) {
        const after = await tx.disposal.update({ where: { id: d.id }, data: { showId: show.id } });
        await batch.log('Disposal', d.id, 'update', d, after, `Assigned sale/trade #${d.id} to ${show.name}`);
      }
      const cards = await tx.inventoryCard.findMany({
        where: { userId: ctx.userId, showId: null, acquisitionType: 'PURCHASE', dateAcquired: window },
      });
      for (const c of cards) {
        const after = await tx.inventoryCard.update({ where: { id: c.id }, data: { showId: show.id } });
        await batch.log('InventoryCard', c.id, 'update', c, after, `Assigned purchase ${label(c)} to ${show.name}`);
      }
    }
    return show;
  });
}

// ─── Undo ─────────────────────────────────────────────────────────────────

function delegate(tx: Tx, entity: string) {
  const map = { InventoryCard: tx.inventoryCard, Disposal: tx.disposal, Expense: tx.expense, Show: tx.show, Trade: tx.trade } as const;
  const d = map[entity as keyof typeof map];
  if (!d) throw new LedgerError(`${entity} changes can't be undone`);
  // The four delegates share these call shapes; Prisma's types can't express the union.
  return d as unknown as {
    findUnique(a: { where: { id: number } }): Promise<unknown>;
    create(a: { data: object }): Promise<unknown>;
    update(a: { where: { id: number }; data: object }): Promise<unknown>;
    delete(a: { where: { id: number } }): Promise<unknown>;
  };
}

/** Key-order-insensitive: Postgres jsonb reorders object keys on storage. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}
const sameRow = (a: unknown, b: unknown) => canonical(snap(a)) === canonical(b);

/** Undo everything one action did (all logs sharing its batch), newest first. */
export function undo(ctx: Ctx, activityId: number) {
  return write({ ...ctx }, async (tx, batch) => {
    const target = await tx.activityLog.findFirst({ where: { id: activityId, userId: ctx.userId } });
    if (!target) throw new LedgerError('Activity not found', 404);
    if (target.undoneAt) throw new LedgerError('Already undone');
    if (target.source === 'import' || !target.batchId) throw new LedgerError("The import can't be undone from here");
    if (target.action === 'undo') throw new LedgerError('That entry records an undo; it has nothing to reverse');
    const logs = await tx.activityLog.findMany({
      where: { userId: ctx.userId, batchId: target.batchId, undoneAt: null },
      orderBy: { id: 'desc' },
    });
    for (const log of logs) {
      const d = delegate(tx, log.entity);
      const current = await d.findUnique({ where: { id: log.entityId } });
      const { id: _id, ...beforeData } = (log.before ?? {}) as Record<string, unknown>;
      if (log.action === 'create') {
        if (!current) continue;
        if (!sameRow(current, log.after)) throw new LedgerError(`${log.entity} #${log.entityId} changed since; undo that first`, 409);
        await d.delete({ where: { id: log.entityId } });
      } else if (log.action === 'update') {
        if (!sameRow(current, log.after)) throw new LedgerError(`${log.entity} #${log.entityId} changed since; undo that first`, 409);
        await d.update({ where: { id: log.entityId }, data: beforeData });
      } else {
        if (current) throw new LedgerError(`${log.entity} #${log.entityId} already exists again`, 409);
        await d.create({ data: log.before as object });
      }
    }
    await tx.activityLog.updateMany({ where: { batchId: target.batchId }, data: { undoneAt: new Date() } });
    await batch.log(target.entity as Entity, target.entityId, 'undo', null, null, `Undid: ${target.summary}`);
    return { undone: logs.length };
  });
}
