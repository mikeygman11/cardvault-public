import { prisma } from '@/lib/prisma';
import { intParam, ledgerRoute } from '@/lib/ledger/api';
import { LedgerError } from '@/services/ledgerService';

/** The image itself. ?size=thumb for the small one. A photo never changes, so the browser may keep it. */
export const GET = ledgerRoute(async (req, ctx, params) => {
  const thumb = req.nextUrl.searchParams.get('size') === 'thumb';
  const p = await prisma.cardPhoto.findFirst({ where: { id: intParam(params), userId: ctx.userId }, select: { data: !thumb, thumb } });
  const bytes = p && ((thumb ? p.thumb : p.data) as Buffer | undefined);
  if (!bytes) throw new LedgerError('No such photo', 404);
  return new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
});

export const DELETE = ledgerRoute(async (_req, ctx, params) => {
  const { count } = await prisma.cardPhoto.deleteMany({ where: { id: intParam(params), userId: ctx.userId } });
  if (!count) throw new LedgerError('No such photo', 404);
  return { deleted: true };
});
