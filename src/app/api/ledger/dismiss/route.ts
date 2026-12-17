import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';

/** Stop suggesting a card for sale. */
export const POST = ledgerRoute(async (req, ctx) => {
  const { cardId } = await body(req, z.object({ cardId: z.number().int() }));
  const key = { userId: ctx.userId, kind: 'sell-idea', ref: String(cardId) };
  await prisma.dismissal.upsert({ where: { userId_kind_ref: key }, create: key, update: {} });
  return { ok: true };
});
