import { body, ledgerRoute } from '@/lib/ledger/api';
import { moveSchema } from '@/lib/ledger/schemas';
import { moveCollection } from '@/services/ledgerService';

export const POST = ledgerRoute(async (req, ctx) => {
  const { ids, collection } = await body(req, moveSchema);
  return moveCollection(ctx, ids, collection);
});
