import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { sellSchema } from '@/lib/ledger/schemas';
import { sell } from '@/services/ledgerService';

export const POST = ledgerRoute(async (req, ctx, params) => sell(ctx, intParam(params), await body(req, sellSchema)));
