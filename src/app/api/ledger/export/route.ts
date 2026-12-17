import Papa from 'papaparse';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { HEADERS, TABS, inventoryRows, salesRows } from '@/services/googleSheets';

/** GET ?kind=sales|inventory&year=2026 → CSV download (sales log for your accountant, or current inventory). */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const kind = sp.get('kind') === 'inventory' ? 'inventory' : 'sales';
  const year = sp.get('year');
  const ledger = await loadLedger(prisma, ctx.userId);
  if (year && /^\d{4}$/.test(year)) ledger.disposals = ledger.disposals.filter((d) => d.date.startsWith(year));

  const header = kind === 'sales' ? HEADERS[TABS.sales] : HEADERS[TABS.inventory];
  const rows = kind === 'sales' ? salesRows(ledger) : inventoryRows(ledger);
  const csv = Papa.unparse({ fields: header, data: rows });
  const name = kind === 'sales' ? `cardvault-sales-trades${year ? `-${year}` : ''}.csv` : 'cardvault-inventory.csv';
  return new NextResponse(csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` },
  });
});
