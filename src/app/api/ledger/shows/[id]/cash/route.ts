import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { LedgerError } from '@/services/ledgerService';

const amount = z.number().min(0).max(10_000_000).nullable().optional();

/** PATCH { startCash?, endCash? }: the cash you walked in with, and what you counted at the end. */
export const PATCH = ledgerRoute(async (req, ctx, params) => {
  const data = await body(req, z.object({ startCash: amount, endCash: amount }));
  const showId = intParam(params);
  if (!(await prisma.show.findFirst({ where: { id: showId, userId: ctx.userId }, select: { id: true } }))) throw new LedgerError(`No show #${showId}`, 404);
  await prisma.showCash.upsert({ where: { showId }, create: { showId, userId: ctx.userId, ...data }, update: data });
  return { ok: true };
});
