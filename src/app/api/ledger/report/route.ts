import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { serviceUserId } from '@/lib/serviceAuth';
import { runDailyReport } from '@/services/dailyReport';
import { LedgerError } from '@/services/ledgerService';
import { channelStatus } from '@/services/notify';

export const maxDuration = 60;

/** The latest saved report, and which channels are set up. */
export const GET = ledgerRoute(async (_req, ctx) => {
  const r = await prisma.dailyReport.findFirst({ where: { userId: ctx.userId }, orderBy: { date: 'desc' } });
  return { report: r?.data ?? null, updatedAt: r?.updatedAt ?? null, sent: r?.sent ?? null, channels: channelStatus() };
});

/** Run it now. { send: true } also sends it; only the owner's account can, since it goes to the owner's phone. */
export const POST = ledgerRoute(async (req, ctx) => {
  const { send } = await body(req, z.object({ send: z.boolean().default(false) }));
  if (send && serviceUserId() !== ctx.userId) throw new LedgerError('Only the owner account can send reports (SERVICE_USER_ID)', 403);
  return runDailyReport(ctx.userId, { send });
});
