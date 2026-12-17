import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { buildTradeSchema } from '@/lib/ledger/schemas';
import { buildTrade } from '@/services/ledgerService';
import { loadLedger } from '@/lib/ledger/db';
import { cashView, pairOptions, tradeBook } from '@/lib/ledger/tradeBook';

/** Every trade with its cash-view result. GET ?year=2026 */
export const GET = ledgerRoute(async (req, ctx) => {
  const year = req.nextUrl.searchParams.get('year') || undefined;
  const ledger = await loadLedger(prisma, ctx.userId);
  const trades = tradeBook(ledger, { year });
  const sum = (k: 'realized' | 'unrealized' | 'carried' | 'putIn') => Math.round(trades.reduce((s, t) => s + t[k], 0) * 100) / 100;
  return {
    trades,
    summary: {
      trades: trades.length,
      open: trades.filter((t) => t.status === 'open').length,
      closed: trades.filter((t) => t.status === 'closed').length,
      unlinked: trades.filter((t) => t.status === 'unlinked').length,
      putIn: sum('putIn'),
      realized: sum('realized'),
      unrealized: sum('unrealized'),
      leftToSellCount: trades.reduce((s, t) => s + t.leftToSell.length, 0),
      mismatched: trades.filter((t) => Math.abs(t.valueMismatch) >= 0.01).length,
    },
    cashView: cashView(ledger, { year }),
    options: pairOptions(ledger),
  };
});

/** Trade builder: create a trade (or add to one) from cards you gave + cash and cards you got. */
export const POST = ledgerRoute(async (req, ctx) => buildTrade(ctx, await body(req, buildTradeSchema)));
