import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { applyRun } from '@/services/reconcileService';

export const maxDuration = 300;

export const POST = ledgerRoute(async (req, ctx, params) => {
  const { ids } = await body(req, z.object({ ids: z.array(z.string()).max(20_000) }));
  return applyRun(ctx, intParam(params), ids);
});
