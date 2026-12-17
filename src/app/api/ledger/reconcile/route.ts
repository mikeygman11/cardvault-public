import { ledgerRoute } from '@/lib/ledger/api';
import { createRun, listRuns } from '@/services/reconcileService';
import { LedgerError } from '@/services/ledgerService';

export const GET = ledgerRoute(async (_req, ctx) => listRuns(ctx));

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Upload today's Card Ladder exports (multipart, field "files", up to 6).
 * Works from the browser or a scheduled script with the service bearer key.
 */
export const POST = ledgerRoute(async (req, ctx) => {
  const form = await req.formData().catch(() => {
    throw new LedgerError('Send the CSVs as multipart form data (field "files")');
  });
  const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && 'text' in f);
  if (files.length === 0) throw new LedgerError('No files received');
  if (files.length > 6) throw new LedgerError('Upload at most 6 files at once');
  const uploads = [];
  for (const f of files) {
    if (f.size > MAX_BYTES) throw new LedgerError(`${f.name} is larger than 5 MB`);
    uploads.push({ fileName: f.name, text: await f.text() });
  }
  return { id: await createRun(ctx, uploads) };
});
