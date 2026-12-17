import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';

/** GET ?before=<activity id> for paging, &source=web|discord|reconcile|service|import */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const before = Number(sp.get('before')) || undefined;
  const source = sp.get('source') || undefined;
  const rows = await prisma.activityLog.findMany({
    where: { userId: ctx.userId, ...(before && { id: { lt: before } }), ...(source && { source }) },
    orderBy: { id: 'desc' },
    take: 100,
    select: { id: true, entity: true, entityId: true, action: true, source: true, summary: true, batchId: true, undoneAt: true, createdAt: true },
  });
  return { rows, next: rows.length === 100 ? rows[rows.length - 1].id : null };
});
