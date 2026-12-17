import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { paidHow } from '@/lib/ledger/rules';
import { BACKFILL_HEADERS, HOW_LABEL, readBackfill, type PaidSale } from '@/lib/ledger/saleBackfill';
import { LedgerError, setPaidHow } from '@/services/ledgerService';

async function paidSales(userId: string, year?: string | null): Promise<(PaidSale & { where: string })[]> {
  const ledger = await loadLedger(prisma, userId);
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const shows = new Map((ledger.shows ?? []).map((s) => [s.id, s.name]));
  return ledger.disposals
    .filter((d) => !year || d.date.startsWith(year))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .map((d) => ({
      id: d.id, cardId: d.cardId, cardName: cards.get(d.cardId)?.cardName ?? '', subject: cards.get(d.cardId)?.subject ?? null, date: d.date,
      total: d.proceeds, how: paidHow(d), cash: d.cashReceived || null, where: (d.showId != null && shows.get(d.showId)) || d.venue || '',
    }));
}

/** The sheet to fill in: every sale and trade with how it was paid. ?year=2026 */
export const GET = ledgerRoute(async (req, ctx) => {
  const year = req.nextUrl.searchParams.get('year');
  const ok = year && /^\d{4}$/.test(year) ? year : null;
  const rows = (await paidSales(ctx.userId, ok)).map((s) => [s.cardId, s.cardName, s.date, s.where, s.total, HOW_LABEL[s.how], s.cash ?? '']);
  const ws = XLSX.utils.aoa_to_sheet([[...BACKFILL_HEADERS], ...rows]);
  ws['!cols'] = [8, 70, 12, 26, 11, 20, 11].map((wch) => ({ wch }));
  ws['!autofilter'] = { ref: `A1:G${rows.length + 1}` };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Cash or trade');
  return new NextResponse(new Uint8Array(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="cash-or-trade${ok ? `-${ok}` : ''}.xlsx"`,
    },
  });
});

/** Read a filled-in sheet and say what it would change. Saves nothing. */
export const POST = ledgerRoute(async (req, ctx) => {
  const form = await req.formData().catch(() => { throw new LedgerError('Send the file as multipart form data'); });
  const f = form.get('file');
  if (!f || typeof f !== 'object' || !('arrayBuffer' in f)) throw new LedgerError('No file received');
  if (f.size > 4 * 1024 * 1024) throw new LedgerError(`${f.name} is larger than 4 MB`);
  let rows: unknown[][];
  try {
    const wb = XLSX.read(Buffer.from(await f.arrayBuffer()));
    rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, blankrows: true });
  } catch {
    throw new LedgerError(`I can't open ${f.name}. Use an Excel or CSV file.`);
  }
  return readBackfill(rows, await paidSales(ctx.userId));
});

const schema = z.object({
  changes: z.array(z.object({ id: z.number().int(), how: z.enum(['CASH', 'TRADE', 'BOTH']), cash: z.number().nonnegative().nullable() })).min(1).max(50),
  /** More requests follow, so hold the Sheet sync until the last one. */
  more: z.boolean().optional(),
});

/** Save a group of changes as one undoable step. */
export const PATCH = ledgerRoute(async (req, ctx) => {
  const { changes, more } = await body(req, schema);
  return setPaidHow(ctx, changes, { afterWrite: !more });
});
