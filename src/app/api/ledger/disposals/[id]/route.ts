import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { disposalPatchSchema } from '@/lib/ledger/schemas';
import { reverseDisposal, updateDisposal } from '@/services/ledgerService';

export const PATCH = ledgerRoute(async (req, ctx, params) => updateDisposal(ctx, intParam(params), await body(req, disposalPatchSchema)));

/** Removes the sale/trade record and returns the card to inventory. */
export const DELETE = ledgerRoute(async (_req, ctx, params) => reverseDisposal(ctx, intParam(params)));
