import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { fromYmd } from '@/lib/ledger/db';

/** GET ?year=2026&type=SALE|TRADE&collection=PC|BUSINESS&q=text */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const year = sp.get('year');
  const type = sp.get('type');
  const collection = sp.get('collection');
  const q = sp.get('q')?.trim();
  return prisma.disposal.findMany({
    where: {
      userId: ctx.userId,
      ...(year && /^\d{4}$/.test(year) && { date: { gte: fromYmd(`${year}-01-01`), lte: fromYmd(`${year}-12-31`) } }),
      ...(type === 'SALE' || type === 'TRADE' ? { type } : {}),
      card: {
        ...(collection === 'PC' || collection === 'BUSINESS' ? { collection } : {}),
        ...(q && { OR: [{ cardName: { contains: q, mode: 'insensitive' } }, { subject: { contains: q, mode: 'insensitive' } }] }),
      },
    },
    include: {
      card: { select: { id: true, cardName: true, subject: true, collection: true, category: true } },
      show: { select: { id: true, name: true } },
    },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: 5000,
  });
});
