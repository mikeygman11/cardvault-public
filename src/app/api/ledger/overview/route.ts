import { collectionStats, soldStats } from '@/lib/ledger/soldStats';
import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { round2 } from '@/lib/ledger/types';
import { readBooks } from '@/services/cardBooks';
import { netCost } from '@/services/ownerSheets';

/** The home page: what the cards are worth, what's in them, and how the latest shows went. Read-only. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const ledger = await loadLedger(prisma, ctx.userId);
  const latest = (kind: string) => prisma.reconcileRun.findFirst({
    where: { userId: ctx.userId, status: 'APPLIED', kind: { contains: kind } },
    orderBy: { id: 'desc' }, select: { diff: true },
  });
  const [money, books, run, collection] = await Promise.all([
    netCost(ctx.userId, ledger), readBooks(ctx.userId, undefined, ledger), latest('sold'), latest('collection'),
  ]);
  const side = (pc: boolean) => {
    const held = ledger.cards.filter((c) => c.status === 'HOLDING' && (c.collection === 'PC') === pc);
    return { n: held.length, cost: round2(held.reduce((s, c) => s + c.costBasis, 0)), value: round2(held.reduce((s, c) => s + (c.currentValue ?? 0), 0)) };
  };
  return {
    exported: collectionStats((collection?.diff as { files?: Parameters<typeof collectionStats>[0] } | null)?.files ?? []),
    sold: soldStats((run?.diff as { files?: Parameters<typeof soldStats>[0] } | null)?.files ?? []),
    business: side(false), pc: side(true), ladder: money.cardsWorth,
    noValue: ledger.cards.filter((c) => c.status === 'HOLDING' && !c.currentValue).length,
    total: money.total,
    year: { year: books.year, spent: books.spent, sold: books.sold, months: books.months, lastMonth: books.source?.lastMonth ?? null, notInBudget: books.notInBudget },
    shows: books.shows.slice(0, 4).map(({ id, name, month, made, table }) => ({ id, name, month, made, table })),
    showsMade: round2(books.shows.reduce((s, x) => s + x.made, 0)), showCount: books.shows.length,
  };
});
