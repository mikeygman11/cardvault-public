import { createHash } from 'node:crypto';
import { z } from 'zod';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { ladderTab } from '@/lib/ledger/ladderTabs';
import { readLadderTabs } from '@/services/googleSheets';
import { LedgerError } from '@/services/ledgerService';
import { createRun, previewRun } from '@/services/reconcileService';

// The first request is read-only. A second click can stage the same data for
// review. The regular Apply route is still the only way to change inventory.
export const POST = ledgerRoute(async (req, ctx) => {
  if (ctx.source !== 'web') throw new LedgerError('Sign in to preview the connected workbook.', 403);
  const { revision } = await body(req, z.object({ revision: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict());
  const tabs = await readLadderTabs(ctx.userId).catch(() => {
    throw new LedgerError('Could not read the connected Google Sheet. Check access in Settings.');
  });
  if (!tabs) throw new LedgerError('Sign in as the owner of the connected Google Sheet.', 403);
  if (!tabs.length) throw new LedgerError('No import tabs found. Add General Collection or General Sold to the connected workbook first.');
  const uploads = tabs.map(t => {
    try {
      return ladderTab(t.title, t.rows);
    } catch (e) {
      throw new LedgerError(e instanceof Error ? e.message : 'Check your import tabs.');
    }
  });
  const current = createHash('sha256').update(JSON.stringify(uploads)).digest('hex');
  if (!revision) return { revision: current, summary: await previewRun(ctx, uploads) };
  if (current !== revision) throw new LedgerError('The sheet changed. Preview again before continuing.', 409);
  return { id: await createRun(ctx, uploads) };
});
