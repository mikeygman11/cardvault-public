import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { mergeTrades } from '@/services/ledgerService';

/** POST { tradeIds }: fold those trades into this one (e.g. one deal logged as several trades). */
export const POST = ledgerRoute(async (req, ctx, params) => {
  const { tradeIds } = await body(req, z.object({ tradeIds: z.array(z.number().int()).min(1).max(50) }));
  return mergeTrades(ctx, intParam(params), tradeIds);
});
