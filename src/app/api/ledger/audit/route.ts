import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { runAudit } from '@/lib/ledger/audit';
import { loadLedger } from '@/lib/ledger/db';

export const GET = ledgerRoute(async (_req, ctx) => {
  const [ledger, lastRun] = await Promise.all([
    loadLedger(prisma, ctx.userId),
    prisma.reconcileRun.findFirst({ where: { userId: ctx.userId }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true, status: true, summary: true } }),
  ]);
  return { checks: runAudit(ledger), lastReconcile: lastRun };
});
