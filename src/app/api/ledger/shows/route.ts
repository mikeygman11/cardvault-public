import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { showPl } from '@/lib/ledger/metrics';
import { showSchema } from '@/lib/ledger/schemas';
import { lateShowSales, showCashFlow } from '@/lib/ledger/shows';
import { saveShow } from '@/services/ledgerService';

/** All shows with card-based P&L, real cash in/out, and sales logged in the days after. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const [ledger, rows, carried] = await Promise.all([
    loadLedger(prisma, ctx.userId),
    prisma.show.findMany({ where: { userId: ctx.userId }, select: { id: true, cashIn: true, cashOut: true, cashNotes: true } }),
    prisma.showCash.findMany({ where: { userId: ctx.userId } }),
  ]);
  const cash = new Map(rows.map((r) => [r.id, r]));
  const late = lateShowSales(ledger);
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const pocket = new Map(carried.map((r) => [r.showId, r]));
  const amount = (x: { toString(): string } | null | undefined) => (x == null ? null : Number(x));
  return ledger.shows
    .map((s) => {
      const c = cash.get(s.id);
      return {
        ...s,
        pl: showPl(ledger, s.id),
        cash: { ...showCashFlow(ledger, s.id), start: amount(pocket.get(s.id)?.startCash), counted: amount(pocket.get(s.id)?.endCash) },
        cashIn: c?.cashIn === null || c?.cashIn === undefined ? null : Number(c.cashIn),
        cashOut: c?.cashOut === null || c?.cashOut === undefined ? null : Number(c.cashOut),
        cashNotes: c?.cashNotes ?? null,
        lateSales: (late.get(s.id) ?? []).map((d) => ({ id: d.id, date: d.date, proceeds: d.proceeds, realizedPl: d.realizedPl, cardId: d.cardId, cardName: cards.get(d.cardId)?.cardName ?? '', venue: d.venue })),
      };
    })
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
});

export const POST = ledgerRoute(async (req, ctx) => saveShow(ctx, null, await body(req, showSchema)));
