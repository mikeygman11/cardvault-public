import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { showTally } from '@/lib/ledger/metrics';

/** Live show tally (card_pl /show_summary). GET ?showId=3 | ?text=bordentown, &since=YYYY-MM-DD (default today). */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const showId = sp.get('showId') ? Number(sp.get('showId')) : undefined;
  const text = sp.get('text')?.trim() || undefined;
  const ledger = await loadLedger(prisma, ctx.userId);
  const show = showId !== undefined ? ledger.shows.find((s) => s.id === showId) : undefined;
  const since = sp.get('since') || show?.startDate || todayYmd();
  return { since, show: show ?? null, ...showTally(ledger, { showId, text, since }) };
});
