import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { addGivenToTrade } from '@/services/ledgerService';

/** POST { disposalIds }: add more cards you gave up (their trade records) to this trade. */
export const POST = ledgerRoute(async (req, ctx, params) => {
  const { disposalIds } = await body(req, z.object({ disposalIds: z.array(z.number().int()).min(1).max(50) }));
  return addGivenToTrade(ctx, intParam(params), disposalIds);
});
