import { prisma } from '@/lib/prisma';
import { toYmd } from '@/lib/ledger/db';
import { predictPrice, readPrices, samples, type PriceRead } from '@/lib/ledger/priceModel';
import { round2, type Ledger } from '@/lib/ledger/types';

export interface PriceSummary extends PriceRead {
  /** Cards you hold, at Card Ladder and at what your own sales say they'd bring. */
  holding: { ladder: number; expected: number; noValue: number };
}

export async function priceSummary(userId: string, ledger: Ledger): Promise<PriceSummary> {
  const rows = await prisma.cardValuePoint.findMany({ where: { userId }, select: { key: true, date: true, value: true } });
  const read = readPrices(samples(ledger, rows.map((r) => ({ key: r.key, date: toYmd(r.date), value: Number(r.value) }))));
  const held = ledger.cards.filter((c) => c.status === 'HOLDING');
  const sum = (f: (c: (typeof held)[number]) => number) => round2(held.reduce((s, c) => s + f(c), 0));
  return {
    ...read,
    holding: {
      ladder: sum((c) => c.currentValue ?? 0), noValue: held.filter((c) => !c.currentValue).length,
      expected: sum((c) => (!c.currentValue ? 0 : read.useModel ? predictPrice(read.model!, c.currentValue, c.costBasis).cash : c.currentValue)),
    },
  };
}
