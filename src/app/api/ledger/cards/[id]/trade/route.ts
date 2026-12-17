import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { tradeSchema } from '@/lib/ledger/schemas';
import { trade } from '@/services/ledgerService';

export const POST = ledgerRoute(async (req, ctx, params) => trade(ctx, intParam(params), await body(req, tradeSchema)));
