import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { DEFAULT_INCOME_TAX_RATE, DEFAULT_SALES_TAX_RATE } from '@/lib/ledger/constants';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { incomeTaxEstimate, netTaxableByShow, quarterOf, quartersWithActivity, salesTaxForQuarter } from '@/lib/ledger/tax';

const rateParam = (v: string | null, fallback: number) => {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback;
};

/** GET ?year=2026&quarter=3&rate=6.625&incomeRate=25 (defaults: current quarter, NJ rate, 25%). */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const now = quarterOf(todayYmd());
  const year = Number(sp.get('year')) || now.year;
  const quarter = Number(sp.get('quarter')) || now.quarter;
  if (quarter < 1 || quarter > 4) throw new Error('quarter must be 1-4');
  const rate = rateParam(sp.get('rate'), DEFAULT_SALES_TAX_RATE);
  const incomeRate = rateParam(sp.get('incomeRate'), DEFAULT_INCOME_TAX_RATE);

  const ledger = await loadLedger(prisma, ctx.userId);
  const q = salesTaxForQuarter(ledger, year, quarter, rate);
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const shows = new Map(ledger.shows.map((s) => [s.id, s.name]));
  const disposals = new Map(ledger.disposals.map((d) => [d.id, d]));

  return {
    quarter: {
      ...q,
      sales: q.sales.map((s) => {
        const d = disposals.get(s.disposalId)!;
        return { ...s, cardName: cards.get(s.cardId)?.cardName ?? '', venue: d.venue, show: d.showId === null ? null : shows.get(d.showId) ?? null };
      }),
    },
    quarters: quartersWithActivity(ledger).map((x) => ({ ...x, owed: salesTaxForQuarter(ledger, x.year, x.quarter, rate).owed })),
    netTaxableByShow: netTaxableByShow(ledger, rate),
    incomeTax: incomeTaxEstimate(ledger, String(year), incomeRate),
  };
});
