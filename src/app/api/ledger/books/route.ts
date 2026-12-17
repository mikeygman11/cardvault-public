import { NextResponse } from 'next/server';
import { z } from 'zod';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { GROUPS, type Group } from '@/lib/ledger/cardBooks';
import { addLine, booksWorkbook, budgetRows, readBooks, removeLine, setGroup } from '@/services/cardBooks';

const year = (v: string | null) => (v && /^\d{4}$/.test(v) ? v : undefined);

/** Card money by line, group and show. ?file=1 downloads the year as a workbook; ?budget=1 gives what the budget is missing, in its columns. */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  if (sp.get('budget')) return budgetRows(ctx.userId, year(sp.get('year')));
  if (!sp.get('file')) return readBooks(ctx.userId, year(sp.get('year')));
  const f = await booksWorkbook(ctx.userId, year(sp.get('year')));
  return new NextResponse(new Uint8Array(f.bytes), {
    headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${f.name}"` },
  });
});

const group = z.enum(Object.keys(GROUPS) as [Group, ...Group[]]);
const schema = z.union([
  z.object({ keys: z.array(z.string().min(1).max(600)).min(1).max(500), group: z.union([group, z.enum(['flip', 'reset'])]) }),
  z.object({
    add: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'That date isn\'t real'),
      what: z.string().trim().min(1, 'Say what it was').max(200), notes: z.string().trim().max(300).default(''), account: z.string().trim().max(60).default(''),
      amount: z.number().positive().max(1_000_000), way: z.enum(['in', 'out']), group,
    }),
  }),
  z.object({ remove: z.string().min(1).max(600) }),
]);

/** Move lines to another group, add a line, or remove one that was added here. */
export const POST = ledgerRoute(async (req, ctx) => {
  const b = await body(req, schema);
  if ('keys' in b) await setGroup(ctx.userId, b.keys, b.group);
  else if ('add' in b) return addLine(ctx, b.add);
  else await removeLine(ctx.userId, b.remove);
  return { ok: true };
});
