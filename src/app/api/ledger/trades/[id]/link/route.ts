import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { linkReceivedCards } from '@/services/ledgerService';

/** POST { cardIds, unlink? }: link cards you received in this trade (or unlink them). */
export const POST = ledgerRoute(async (req, ctx, params) => {
  const { cardIds, unlink } = await body(req, z.object({ cardIds: z.array(z.number().int()).min(1).max(200), unlink: z.boolean().optional() }));
  return linkReceivedCards(ctx, unlink ? null : intParam(params), cardIds);
});
