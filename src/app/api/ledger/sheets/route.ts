import { ledgerRoute } from '@/lib/ledger/api';
import { syncLedgerToSheet } from '@/services/googleSheets';
import { LedgerError } from '@/services/ledgerService';
import { importSheet, netCost } from '@/services/ownerSheets';

/** Lots, budget, and how the budget compares with the app. */
export const GET = ledgerRoute(async (_req, ctx) => netCost(ctx.userId));

/** Upload Lots.xlsx, the card purchases workbook and/or the master budget (multipart "files"). The kind is detected by content. */
export const POST = ledgerRoute(async (req, ctx) => {
  const form = await req.formData().catch(() => { throw new LedgerError('Send the files as multipart form data'); });
  const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && 'arrayBuffer' in f).slice(0, 4);
  if (!files.length) throw new LedgerError('No files received');
  const imported = [];
  for (const f of files) {
    if (f.size > 4 * 1024 * 1024) throw new LedgerError(`${f.name} is larger than 4 MB`);
    imported.push(await importSheet(ctx.userId, f.name, Buffer.from(await f.arrayBuffer())));
  }
  if (imported.some((i) => i.kind === 'books')) await syncLedgerToSheet(ctx.userId);
  return { imported };
});
