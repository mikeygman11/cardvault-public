import { body, ledgerRoute } from '@/lib/ledger/api';
import { buyLotSchema } from '@/lib/ledger/schemas';
import { buyLot } from '@/services/ledgerService';

export const POST = ledgerRoute(async (req, ctx) => buyLot(ctx, await body(req, buyLotSchema)));
