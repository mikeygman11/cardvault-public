import { prisma } from '@/lib/prisma';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { cardPatchSchema } from '@/lib/ledger/schemas';
import { deleteCard, LedgerError, updateCard } from '@/services/ledgerService';

export const GET = ledgerRoute(async (_req, ctx, params) => {
  const id = intParam(params);
  const card = await prisma.inventoryCard.findFirst({
    where: { id, userId: ctx.userId },
    include: { disposal: { include: { show: true } }, show: true },
  });
  if (!card) throw new LedgerError(`No card #${id}`, 404);
  const activity = await prisma.activityLog.findMany({
    where: {
      userId: ctx.userId,
      OR: [{ entity: 'InventoryCard', entityId: id }, ...(card.disposal ? [{ entity: 'Disposal', entityId: card.disposal.id }] : [])],
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, summary: true, source: true, action: true, createdAt: true, undoneAt: true },
  });
  return { card, activity };
});

export const PATCH = ledgerRoute(async (req, ctx, params) => updateCard(ctx, intParam(params), await body(req, cardPatchSchema)));

export const DELETE = ledgerRoute(async (_req, ctx, params) => deleteCard(ctx, intParam(params)));
