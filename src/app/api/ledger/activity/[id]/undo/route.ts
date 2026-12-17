import { intParam, ledgerRoute } from '@/lib/ledger/api';
import { undo } from '@/services/ledgerService';

export const POST = ledgerRoute(async (_req, ctx, params) => undo(ctx, intParam(params)));
