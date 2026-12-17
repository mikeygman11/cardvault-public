import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { getRun, setFileCollection } from '@/services/reconcileService';

export const GET = ledgerRoute(async (_req, ctx, params) => getRun(ctx, intParam(params)));

/** Correct which collection a file is (PC vs Business) if detection guessed wrong. */
export const PATCH = ledgerRoute(async (req, ctx, params) => {
  const { fileName, collection } = await body(req, z.object({ fileName: z.string(), collection: z.enum(['PC', 'BUSINESS']) }));
  await setFileCollection(ctx, intParam(params), fileName, collection);
  return getRun(ctx, intParam(params));
});
