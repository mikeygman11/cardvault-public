import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { ymd } from '@/lib/ledger/schemas';
import { missedShows } from '@/lib/ledger/shows';

const kind = 'missed-show';

/** Days that look like a show you never added. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const [ledger, no] = await Promise.all([loadLedger(prisma, ctx.userId), prisma.dismissal.findMany({ where: { userId: ctx.userId, kind } })]);
  const skip = new Set(no.map((n) => n.ref));
  return missedShows(ledger).filter((m) => !skip.has(m.startDate));
});

/** POST { startDate }: that wasn't a show; stop asking. */
export const POST = ledgerRoute(async (req, ctx) => {
  const { startDate } = await body(req, z.object({ startDate: ymd }));
  const key = { userId: ctx.userId, kind, ref: startDate };
  await prisma.dismissal.upsert({ where: { userId_kind_ref: key }, create: key, update: {} });
  return { ok: true };
});
