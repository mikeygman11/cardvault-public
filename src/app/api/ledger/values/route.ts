import { z } from 'zod';
import { ledgerRoute } from '@/lib/ledger/api';
import { LedgerError } from '@/services/ledgerService';
import { importHistory } from '@/services/valueHistory';

const dates = z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

/** Old Card Ladder exports (multipart "files" + "dates": JSON list of the day each was downloaded). Adds history only; changes no cards. */
export const POST = ledgerRoute(async (req, ctx) => {
  const form = await req.formData().catch(() => { throw new LedgerError('Send the files as multipart form data'); });
  const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && 'text' in f);
  let when: string[];
  try { when = dates.parse(JSON.parse(String(form.get('dates') ?? '[]'))); } catch { throw new LedgerError('"dates" must be a list of YYYY-MM-DD'); }
  if (!files.length || files.length > 40) throw new LedgerError('Send 1 to 40 files');
  if (when.length !== files.length) throw new LedgerError('Send one date per file');
  if (files.reduce((s, f) => s + f.size, 0) > 4 * 1024 * 1024) throw new LedgerError('Send at most 4 MB at a time');
  return { files: await importHistory(ctx.userId, await Promise.all(files.map(async (f, i) => ({ name: f.name, text: await f.text(), date: when[i] })))) };
});
