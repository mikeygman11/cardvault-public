import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { loadLedger, toYmd } from '@/lib/ledger/db';
import {
  breakdown, cumulativePl, holdingsByCategory, monthDetail, netSpend, plByMonth, plSummary, tradesLoggedAsBuys, type LedgerFilter,
} from '@/lib/ledger/metrics';
import { cashView } from '@/lib/ledger/tradeBook';
import type { Collection } from '@/lib/ledger/types';

/** GET ?year=2026 (omit for all-time) &collection=PC|BUSINESS &month=2026-08 (optional drill-down) */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const year = sp.get('year') && /^\d{4}$/.test(sp.get('year')!) ? sp.get('year')! : undefined;
  const c = sp.get('collection');
  const collection: Collection | undefined = c === 'PC' || c === 'BUSINESS' ? c : undefined;
  const month = sp.get('month') && /^\d{4}-\d{2}$/.test(sp.get('month')!) ? sp.get('month')! : undefined;
  const f: LedgerFilter = { year, collection };

  const [ledger, snapshots] = await Promise.all([
    loadLedger(prisma, ctx.userId),
    prisma.valueSnapshot.findMany({ where: { userId: ctx.userId }, orderBy: { date: 'asc' } }),
  ]);

  const years = Array.from(new Set(ledger.disposals.map((d) => d.date.slice(0, 4)))).sort().reverse();
  return {
    filter: { year: year ?? null, collection: collection ?? null },
    years,
    summary: plSummary(ledger, f),
    cashView: cashView(ledger, f),
    netSpend: netSpend(ledger, f),
    tradesLoggedAsBuys: tradesLoggedAsBuys(ledger, f).loggedAsBuys,
    byMonth: plByMonth(ledger, f),
    byShow: breakdown(ledger, 'show', f),
    byCategory: breakdown(ledger, 'category', f),
    byPaymentMethod: breakdown(ledger, 'paymentMethod', f),
    byCollection: breakdown(ledger, 'collection', f),
    cumulative: cumulativePl(ledger, f),
    holdingsByCategory: holdingsByCategory(ledger, collection),
    monthDetail: month ? monthDetail(ledger, month, collection) : null,
    snapshots: snapshots
      .filter((s) => !collection || s.collection === collection)
      .map((s) => ({ date: toYmd(s.date), collection: s.collection, holdingsCount: s.holdingsCount, costBasis: Number(s.costBasis), marketValue: Number(s.marketValue) })),
  };
});
