import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { receivedCandidates, tradeBook } from '@/lib/ledger/tradeBook';
import { removeTrade, LedgerError, updateTrade } from '@/services/ledgerService';
import { removeTradeSchema } from '@/lib/ledger/schemas';

export const DELETE = ledgerRoute(async (req, ctx, params) =>
  removeTrade(ctx, intParam(params), await body(req, removeTradeSchema)));

/** One trade, plus cards that might be what you received and other trades the same day (to merge). */
export const GET = ledgerRoute(async (_req, ctx, params) => {
  const id = intParam(params);
  const ledger = await loadLedger(prisma, ctx.userId);
  const book = tradeBook(ledger);
  const trade = book.find((t) => t.id === id);
  if (!trade) throw new LedgerError(`No trade #${id}`, 404);
  const { candidates, suggested, remaining } = receivedCandidates(ledger, id);
  return {
    trade,
    candidates: candidates.map((c) => ({ id: c.id, cardName: c.cardName, costBasis: c.costBasis, status: c.status, collection: c.collection })),
    suggested,
    remaining,
    sameDay: book.filter((t) => t.id !== id && t.date === trade.date).map((t) => ({ id: t.id, counterparty: t.counterparty, given: t.given.map((g) => g.cardName), status: t.status })),
  };
});

export const PATCH = ledgerRoute(async (req, ctx, params) => {
  const patch = await body(req, z.object({ counterparty: z.string().trim().max(200).nullish(), notes: z.string().trim().max(2000).nullish() }));
  return updateTrade(ctx, intParam(params), { counterparty: patch.counterparty || null, notes: patch.notes || null });
});
