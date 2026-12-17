import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { searchTerms } from '@/lib/ledger/search';
import { buySchema } from '@/lib/ledger/schemas';
import { buy } from '@/services/ledgerService';

const STATUS: Record<string, Prisma.InventoryCardWhereInput['status']> = {
  holding: 'HOLDING',
  sold: 'SOLD',
  traded: 'TRADED',
  disposed: { in: ['SOLD', 'TRADED'] },
};

/** GET ?status=holding|sold|traded|disposed|all&collection=PC|BUSINESS&q=text */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const status = sp.get('status') ?? 'holding';
  const collection = sp.get('collection');
  const q = sp.get('q')?.trim();
  const cards = await prisma.inventoryCard.findMany({
    where: {
      userId: ctx.userId,
      ...(status !== 'all' && { status: STATUS[status] ?? 'HOLDING' }),
      ...(collection === 'PC' || collection === 'BUSINESS' ? { collection } : {}),
      ...(q && {
        // Every word must match something, in any order.
        AND: searchTerms(q).map((t): Prisma.InventoryCardWhereInput => ({
          OR: t.amount !== null
            ? [{ costBasis: t.amount }, { disposal: { proceeds: t.amount } }]
            : [
                ...[t.text, t.alt].flatMap((w) => (w ? [{ cardName: { contains: w, mode: 'insensitive' as const } }, { subject: { contains: w, mode: 'insensitive' as const } }] : [])),
                { gradedCert: { contains: t.text } },
                ...(t.id !== null ? [{ id: t.id }] : []),
              ],
        })),
      }),
    },
    include: { disposal: true, show: { select: { id: true, name: true } } },
    orderBy: [{ dateAcquired: 'desc' }, { id: 'desc' }],
    take: 3000,
  });
  return cards;
});

export const POST = ledgerRoute(async (req, ctx) => buy(ctx, await body(req, buySchema)));
