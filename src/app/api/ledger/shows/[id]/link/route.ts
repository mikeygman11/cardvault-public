import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { linkSalesSchema } from '@/lib/ledger/schemas';
import { linkSalesToShow } from '@/services/ledgerService';

export const POST = ledgerRoute(async (req, ctx, params) => {
  const { disposalIds } = await body(req, linkSalesSchema);
  return linkSalesToShow(ctx, intParam(params), disposalIds);
});
