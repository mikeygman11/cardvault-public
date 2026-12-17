import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { lotNote, lotTrades } from '@/lib/ledger/lotTrades';
import { buildTrade, LedgerError } from '@/services/ledgerService';
import { latestLots } from '@/services/ownerSheets';

const KIND = 'lot-trade';

async function proposals(userId: string) {
  const [ledger, lots, seen] = await Promise.all([
    loadLedger(prisma, userId), latestLots(userId), prisma.dismissal.findMany({ where: { userId, kind: KIND } }),
  ]);
  return { hasLots: !!lots, trades: lotTrades(ledger, lots?.data.lots ?? [], new Set(seen.map((s) => s.ref))) };
}

/** Trades the Lots sheet describes that aren't paired in the app yet. Read-only. */
export const GET = ledgerRoute(async (_req, ctx) => proposals(ctx.userId));

const schema = z.union([
  z.object({ pair: z.array(z.string().max(300)).min(1).max(200) }),
  z.object({ dismiss: z.string().min(1).max(300) }),
]);

/** Pair the named deals as proposed (each its own undoable trade), or stop offering one. */
export const POST = ledgerRoute(async (req, ctx) => {
  const b = await body(req, schema);
  if ('dismiss' in b) {
    const key = { userId: ctx.userId, kind: KIND, ref: b.dismiss };
    await prisma.dismissal.upsert({ where: { userId_kind_ref: key }, create: key, update: {} });
    return { paired: 0, failed: [] };
  }
  const failed: { name: string; why: string }[] = [];
  let paired = 0;
  const { trades } = await proposals(ctx.userId);
  for (const t of trades.filter((x) => b.pair.includes(x.key))) {
    try {
      await buildTrade(ctx, { date: t.date, notes: lotNote(t.key), given: t.out.map((o) => o.cardId), received: t.in.map((c) => c.cardId) });
      paired++;
    } catch (e) {
      if (!(e instanceof LedgerError)) throw e;
      failed.push({ name: t.name, why: e.message });
    }
  }
  return { paired, failed };
});
