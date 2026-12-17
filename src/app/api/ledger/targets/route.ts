import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { LedgerError } from '@/services/ledgerService';

export const GET = ledgerRoute(async (_req, ctx) => prisma.buyTarget.findMany({ where: { userId: ctx.userId }, orderBy: { id: 'desc' } }));

export const POST = ledgerRoute(async (req, ctx) => {
  const t = await body(req, z.object({ query: z.string().trim().min(3).max(95), maxPrice: z.coerce.number().positive().max(1_000_000) }));
  if ((await prisma.buyTarget.count({ where: { userId: ctx.userId } })) >= 30) throw new LedgerError('30 watches is the limit. Remove one first.');
  return prisma.buyTarget.create({ data: { userId: ctx.userId, ...t } });
});

export const DELETE = ledgerRoute(async (req, ctx) => {
  const id = Number(req.nextUrl.searchParams.get('id'));
  if (!Number.isInteger(id)) throw new LedgerError('Which watch?');
  await prisma.buyTarget.deleteMany({ where: { id, userId: ctx.userId } });
  return { ok: true };
});
