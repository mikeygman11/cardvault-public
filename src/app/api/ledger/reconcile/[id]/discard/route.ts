import { intParam, ledgerRoute } from '@/lib/ledger/api';
import { discardRun } from '@/services/reconcileService';

export const POST = ledgerRoute(async (_req, ctx, params) => {
  await discardRun(ctx, intParam(params));
  return { ok: true };
});
