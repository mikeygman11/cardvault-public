import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { flagTrades } from '@/lib/ledger/tradeFlags';
import { latestLots } from '@/services/ownerSheets';
import { updateDisposal } from '@/services/ledgerService';

/** Cash sales that look like trades, with the evidence. Read-only. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const [ledger, lots, seen] = await Promise.all([
    loadLedger(prisma, ctx.userId), latestLots(ctx.userId), prisma.dismissal.findMany({ where: { userId: ctx.userId, kind: 'cash-sale' } }),
  ]);
  const sales = ledger.disposals.filter((d) => d.type === 'SALE').length;
  return {
    flags: flagTrades(ledger, lots?.data.lots ?? [], new Set(seen.map((s) => Number(s.ref)))),
    counts: { sales, trades: ledger.disposals.length - sales, confirmedCash: seen.length },
    hasLots: !!lots,
  };
});

const schema = z.object({ disposalId: z.number().int(), was: z.enum(['trade', 'cash']) });

/** The owner's answer: "trade" reclassifies the sale (undoable), "cash" stops asking. */
export const POST = ledgerRoute(async (req, ctx) => {
  const { disposalId, was } = await body(req, schema);
  if (was === 'trade') {
    await updateDisposal(ctx, disposalId, { type: 'TRADE' });
    const d = await prisma.disposal.findFirst({ where: { id: disposalId, userId: ctx.userId }, select: { tradeId: true } });
    return { tradeId: d?.tradeId ?? null };
  }
  const key = { userId: ctx.userId, kind: 'cash-sale', ref: String(disposalId) };
  await prisma.dismissal.upsert({ where: { userId_kind_ref: key }, create: key, update: {} });
  return { tradeId: null };
});
