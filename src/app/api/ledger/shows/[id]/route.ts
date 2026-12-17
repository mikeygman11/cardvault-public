import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { showSchema } from '@/lib/ledger/schemas';
import { saveShow } from '@/services/ledgerService';

export const PATCH = ledgerRoute(async (req, ctx, params) => saveShow(ctx, intParam(params), await body(req, showSchema)));
