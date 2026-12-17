import { ledgerRoute } from '@/lib/ledger/api';
import { sheetSyncStatus, syncLedgerToSheet } from '@/services/googleSheets';

/** Last sync outcome and any config problems. */
export const GET = ledgerRoute(async (_req, ctx) => sheetSyncStatus(ctx.userId));

/** "Sync now": pull Sheet edits, then rewrite the Sheet. */
export const POST = ledgerRoute(async (_req, ctx) => {
  const result = await syncLedgerToSheet(ctx.userId);
  return { result, status: await sheetSyncStatus(ctx.userId) };
});
