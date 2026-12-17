import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';

/** Which photos exist, without the images: [{ id, cardId, side }], fronts first. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const rows = await prisma.cardPhoto.findMany({ where: { userId: ctx.userId }, select: { id: true, cardId: true, side: true }, orderBy: { id: 'asc' } });
  const rank = (s: string) => (s === 'front' ? 0 : s === 'back' ? 1 : 2);
  return rows.sort((a, b) => rank(a.side) - rank(b.side) || a.id - b.id);
});
