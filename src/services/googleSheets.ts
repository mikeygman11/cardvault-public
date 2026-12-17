import { google, sheets_v4 } from 'googleapis';
import { prisma } from '@/lib/prisma';
import { envValue, serviceUserId } from '@/lib/serviceAuth';
import { googleCredentials, GoogleKeyError } from '@/lib/googleKey';
import { loadLedger } from '@/lib/ledger/db';
import {
  diffSheet, INVENTORY_COLUMNS, inventoryRows, parseCell, SALES_COLUMNS, salesRows, SheetValueError,
  type Cell, type CellConflict, type ColumnSpec,
} from '@/lib/ledger/sheetSync';
import { BUDGET_COLUMNS, budgetRow, GROUPS } from '@/lib/ledger/cardBooks';
import type { Ledger } from '@/lib/ledger/types';
import { ladderTabs, type LadderTab } from '@/lib/ledger/ladderTabs';

/**
 * Two-way Google Sheet sync (logic in lib/ledger/sheetSync.ts):
 *  - "Inventory" and "Sales & Trades" are editable in the Sheet; edits are
 *    pulled into the ledger (logged as source "sheet"), then the tabs are
 *    rewritten from the ledger.
 *  - "Net Worth Summary" is one row per month (PC, Business, total, change),
 *    write-only.
 *  - "Card Money" and "By Show" (once a master budget is uploaded): every card
 *    line in the budget's own columns, and what each show made. Write-only.
 * Only SERVICE_USER_ID's ledger syncs. Runs after every app write, on "Sync
 * now", the Discord /sync command, the nightly cron, and the optional Apps
 * Script trigger in the Sheet. Never throws: the outcome is stored on
 * SheetSyncState and shown in the app.
 */

export const TABS = { inventory: 'Inventory', sales: 'Sales & Trades', summary: 'Net Worth Summary' } as const;
const SUMMARY_HEADER = ['Month', 'PC Value', 'Business Value', 'Total Value', 'Change From Prior Month'];

export const HEADERS: Record<string, string[]> = {
  [TABS.inventory]: INVENTORY_COLUMNS.map((c) => c.header),
  [TABS.sales]: SALES_COLUMNS.map((c) => c.header),
  [TABS.summary]: SUMMARY_HEADER,
};

/** Written only, and only once a master budget is uploaded. */
const MONEY_TABS = {
  money: { title: 'Card Money', header: [...BUDGET_COLUMNS, 'Group', 'Comes From'] },
  shows: { title: 'By Show', header: ['Month', 'Show', 'Cash Taken', 'Cash Back', 'Venmo, Zelle, PayPal', 'Cards Bought', 'Table', 'Made'] },
} as const;

export { inventoryRows, salesRows };

/** Read explicitly named import tabs only. Never call sync or create tabs here. */
export async function readLadderTabs(userId: string) {
  const spreadsheetId = envValue('GOOGLE_SHEET_ID');
  if (userId !== serviceUserId() || !spreadsheetId || sheetsConfigProblems(userId).length) return null;
  const client = getSheetsClient();
  if (!client) return null;
  const meta = await client.spreadsheets.get({ spreadsheetId, fields: 'sheets(properties(title))' });
  const titles = new Set(meta.data.sheets?.map(s => s.properties?.title));
  const found = ladderTabs.filter(t => titles.has(t));
  if (!found.length) return [];
  const res = await client.spreadsheets.values.batchGet({
    spreadsheetId, ranges: found.map(t => `'${t}'!A1:Z10002`), valueRenderOption: 'FORMULA',
  });
  return found.map((title: LadderTab, i) => ({ title, rows: res.data.valueRanges?.[i]?.values ?? [] }));
}

export interface SyncResult {
  status: 'ok' | 'skipped' | 'error';
  message: string;
  at: string;
  pulled?: {
    applied: string[];
    added: string[];
    rejected: string[];
    conflicts: CellConflict[];
  };
}

let _client: sheets_v4.Sheets | null = null;

export function sheetsConfigProblems(userId?: string): string[] {
  const hasJson = !!envValue('GOOGLE_SERVICE_ACCOUNT_JSON');
  const missing = [
    ...(hasJson ? [] : ['GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'].filter((k) => !envValue(k))),
    ...['GOOGLE_SHEET_ID', 'SERVICE_USER_ID'].filter((k) => !envValue(k)),
  ];
  const problems = missing.length
    ? [`Missing in Vercel: ${missing.join(', ')}${hasJson ? '' : ' (or paste the whole key file into GOOGLE_SERVICE_ACCOUNT_JSON instead of the email and key)'}`]
    : [];
  try {
    googleCredentials();
  } catch (e) {
    problems.push(e instanceof GoogleKeyError ? e.message : 'The Google credentials could not be read.');
  }
  const configured = serviceUserId();
  if (userId && configured && userId !== configured) {
    problems.push(
      `SERVICE_USER_ID in Vercel is "${configured}" but this account's id is "${userId}". ` +
        'Set it to the second value and redeploy, so this account syncs (the Discord bot uses it too).'
    );
  }
  return problems;
}

function getSheetsClient(): sheets_v4.Sheets | null {
  if (_client) return _client;
  let creds: { email: string; key: string } | null;
  try {
    creds = googleCredentials();
  } catch {
    return null; // reported by sheetsConfigProblems
  }
  if (!creds) return null;
  const auth = new google.auth.JWT({ email: creds.email, key: creds.key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  _client = google.sheets({ version: 'v4', auth });
  return _client;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function collectionValues(l: Ledger) {
  let pc = 0;
  let business = 0;
  for (const c of l.cards) {
    if (c.status !== 'HOLDING') continue;
    const v = c.currentValue ?? c.costBasis; // market value where known, else cost
    if (c.collection === 'PC') pc += v;
    else business += v;
  }
  return { pc: r2(pc), business: r2(business), total: r2(pc + business) };
}

async function ensureTabs(client: sheets_v4.Sheets, sheetId: string, titles: string[]) {
  const res = await client.spreadsheets.get({ spreadsheetId: sheetId });
  const existing = new Set((res.data.sheets ?? []).map((s) => s.properties?.title).filter(Boolean));
  const missing = titles.filter((t) => !existing.has(t));
  if (missing.length) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: { requests: missing.map((title) => ({ addSheet: { properties: { title } } })) },
    });
  }
  if (missing.includes(TABS.summary)) {
    await client.spreadsheets.values.update({
      spreadsheetId: sheetId, range: `'${TABS.summary}'!A1`, valueInputOption: 'RAW', requestBody: { values: [SUMMARY_HEADER] },
    });
  }
}

async function readTab(client: sheets_v4.Sheets, sheetId: string, title: string): Promise<unknown[][]> {
  const res = await client.spreadsheets.values.get({
    spreadsheetId: sheetId, range: `'${title}'`, valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER',
  });
  return res.data.values ?? [];
}

async function rewriteTab(client: sheets_v4.Sheets, sheetId: string, title: string, rows: Cell[][], extra: unknown[][] = [], header: readonly string[] = HEADERS[title]) {
  await client.spreadsheets.values.clear({ spreadsheetId: sheetId, range: `'${title}'` });
  await client.spreadsheets.values.update({
    spreadsheetId: sheetId, range: `'${title}'!A1`, valueInputOption: 'RAW',
    requestBody: { values: [[...header], ...rows, ...(extra as Cell[][])] },
  });
}

async function writeMoneyTabs(client: sheets_v4.Sheets, sheetId: string, userId: string, ledger: Ledger) {
  const { readBooks } = await import('./cardBooks'); // it imports ledgerService, which imports this module
  const b = await readBooks(userId, undefined, ledger);
  if (!b.source) return;
  const { money, shows } = MONEY_TABS;
  await ensureTabs(client, sheetId, [money.title, shows.title]);
  await rewriteTab(client, sheetId, money.title, b.lines.filter((l) => l.group !== 'skip').map((l) => [...budgetRow(l), GROUPS[l.group], l.from ? 'App' : 'Budget']), [], money.header);
  await rewriteTab(client, sheetId, shows.title, b.shows.map((s) => [s.month, s.name, s.brought, s.cashBack, s.appBack, s.bought, s.table, s.made]), [], shows.header);
}

export function monthLabel(date = new Date()): string {
  return date.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'America/New_York' });
}

async function upsertMonthlySummaryRow(client: sheets_v4.Sheets, sheetId: string, values: { pc: number; business: number; total: number }) {
  const title = TABS.summary;
  const label = monthLabel();
  const res = await client.spreadsheets.values.get({ spreadsheetId: sheetId, range: `'${title}'!A2:E` });
  const rows = res.data.values ?? [];
  const idx = rows.findIndex((r) => r[0] === label);
  const prior = idx > 0 ? rows[idx - 1] : idx === -1 && rows.length > 0 ? rows[rows.length - 1] : null;
  const change = prior ? r2(values.total - Number(prior[3] ?? 0)) : 0;
  const row = [label, values.pc, values.business, values.total, change];
  if (idx >= 0) {
    await client.spreadsheets.values.update({
      spreadsheetId: sheetId, range: `'${title}'!A${idx + 2}:E${idx + 2}`, valueInputOption: 'RAW', requestBody: { values: [row] },
    });
  } else {
    await client.spreadsheets.values.append({
      spreadsheetId: sheetId, range: `'${title}'!A:E`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [row] },
    });
  }
}

// ── pulling Sheet edits into the ledger ───────────────────────────────────

/** Group a tab's cell edits into one patch per row, parsing each value. */
function patchesFor(columns: ColumnSpec[], diff: ReturnType<typeof diffSheet>, ledger: Ledger, rejected: string[], label: string) {
  const patches = new Map<number, { patch: Record<string, unknown>; desc: string[] }>();
  for (const e of diff.edits) {
    try {
      const value = parseCell(e.kind, e.raw, e.header, ledger.shows);
      const p = patches.get(e.id) ?? { patch: {}, desc: [] };
      p.patch[e.field] = value;
      p.desc.push(`${e.header} ${e.from || '—'} → ${e.to || '—'}`);
      patches.set(e.id, p);
    } catch (err) {
      rejected.push(`${label} #${e.id}: ${err instanceof SheetValueError ? err.message : 'invalid value'}`);
    }
  }
  return patches;
}

function newRowInput(columns: ColumnSpec[], row: Record<string, unknown>, ledger: Ledger) {
  const out: Record<string, unknown> = {};
  for (const c of columns) {
    if (!c.field) continue;
    const raw = row[c.header];
    if (raw === undefined || raw === '') continue;
    out[c.field] = parseCell(c.kind, raw, c.header, ledger.shows);
  }
  return out;
}

async function pullSheetEdits(userId: string, sheetInv: unknown[][], sheetSales: unknown[][], state: { inventoryBaseline: unknown; salesBaseline: unknown } | null) {
  // Imported lazily: ledgerService imports this module for afterWrite.
  const svc = await import('./ledgerService');
  const ctx = { userId, source: 'sheet' as const };
  const ledger = await loadLedger(prisma, userId);
  const applied: string[] = [];
  const added: string[] = [];
  const rejected: string[] = [];
  const keepRows: { inventory: unknown[][]; sales: unknown[][] } = { inventory: [], sales: [] };

  const invDiff = diffSheet(INVENTORY_COLUMNS, sheetInv, (state?.inventoryBaseline as Cell[][]) ?? [], inventoryRows(ledger));
  const salesDiff = diffSheet(SALES_COLUMNS, sheetSales, (state?.salesBaseline as Cell[][]) ?? [], salesRows(ledger));
  const conflicts = [...invDiff.conflicts, ...salesDiff.conflicts];

  const run = async (desc: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      return true;
    } catch (err) {
      rejected.push(`${desc}: ${err instanceof Error ? err.message : 'failed'}`);
      return false;
    }
  };

  for (const [id, { patch, desc }] of Array.from(patchesFor(INVENTORY_COLUMNS, invDiff, ledger, rejected, 'Card'))) {
    if (await run(`Card #${id}`, () => svc.write(ctx, (tx, b) => svc.updateCardTx(tx, b, userId, id, patch), { afterWrite: false }))) {
      applied.push(`Card #${id}: ${desc.join(', ')}`);
    }
  }
  for (const [id, { patch, desc }] of Array.from(patchesFor(SALES_COLUMNS, salesDiff, ledger, rejected, 'Sale'))) {
    if (await run(`Sale #${id}`, () => svc.write(ctx, (tx, b) => svc.updateDisposalTx(tx, b, userId, id, patch), { afterWrite: false }))) {
      applied.push(`Sale #${id}: ${desc.join(', ')}`);
    }
  }

  // New card rows (blank Card #).
  for (const row of invDiff.newRows) {
    let input: Record<string, unknown>;
    try {
      input = newRowInput(INVENTORY_COLUMNS, row, ledger);
      if (!input.cardName) throw new SheetValueError('Card is required');
      if (input.costBasis === undefined) throw new SheetValueError('Cost Basis is required');
    } catch (err) {
      rejected.push(`New card row "${row['Card'] ?? ''}": ${err instanceof Error ? err.message : 'invalid'}`);
      keepRows.inventory.push(INVENTORY_COLUMNS.map((c) => row[c.header] ?? ''));
      continue;
    }
    const { costBasis, dateAcquired, ...rest } = input;
    const ok = await run(`New card "${input.cardName}"`, () =>
      svc.write(ctx, (tx, b) => svc.createCard(tx, b, userId, { ...(rest as object), cardName: String(input.cardName), price: Number(costBasis), date: (dateAcquired as string) ?? undefined }), { afterWrite: false })
    );
    if (ok) added.push(`Card "${input.cardName}"`);
    else keepRows.inventory.push(INVENTORY_COLUMNS.map((c) => row[c.header] ?? ''));
  }

  // New sale rows (blank Sale #, Card # of a card you hold).
  for (const row of salesDiff.newRows) {
    const cardId = Number(row['Card #']);
    let input: Record<string, unknown>;
    try {
      if (!Number.isInteger(cardId) || cardId <= 0) throw new SheetValueError('Card # is required');
      input = newRowInput(SALES_COLUMNS, row, ledger);
      if (input.proceeds === undefined) throw new SheetValueError('Proceeds is required');
    } catch (err) {
      rejected.push(`New sale row: ${err instanceof Error ? err.message : 'invalid'}`);
      keepRows.sales.push(SALES_COLUMNS.map((c) => row[c.header] ?? ''));
      continue;
    }
    const ok = await run(`New sale of #${cardId}`, () =>
      svc.write(ctx, (tx, b) => svc.recordDisposal(tx, b, userId, cardId, {
        type: (input.type as 'SALE' | 'TRADE') ?? 'SALE', price: Number(input.proceeds), date: (input.date as string) ?? undefined,
        venue: input.venue as string | null, paymentMethod: input.paymentMethod as string | null, salesTax: input.salesTax as number | null,
        taxRemittedBy: input.taxRemittedBy as 'PLATFORM' | 'ME' | null, notes: input.notes as string | null, buyer: input.counterparty as string | null,
        ...(input.showId !== undefined && { showId: input.showId as number | null }),
      }), { afterWrite: false })
    );
    if (ok) added.push(`Sale of card #${cardId}`);
    else keepRows.sales.push(SALES_COLUMNS.map((c) => row[c.header] ?? ''));
  }

  return { applied, added, rejected, conflicts, keepRows, changed: applied.length + added.length > 0 };
}

// ── the sync ──────────────────────────────────────────────────────────────

const LOCK_MS = 90_000;

export async function syncLedgerToSheet(userId: string): Promise<SyncResult> {
  const at = new Date().toISOString();
  const problems = sheetsConfigProblems(userId);
  const sheetId = envValue('GOOGLE_SHEET_ID');
  const client = getSheetsClient();
  if (problems.length || !sheetId || !client) {
    return { status: 'skipped', message: problems.join('; ') || 'Google Sheet not configured', at };
  }

  // One sync at a time per user. A sync that finds the lease taken marks the
  // state dirty and leaves; the running sync sees that and goes round again,
  // so the newer change still reaches the Sheet. The running sync only lets go
  // of the lease while the state is clean (one atomic update), and a late sync
  // retries the lease once after marking dirty, so a change can't slip into the
  // gap between "nothing new" and "released".
  await prisma.sheetSyncState.upsert({ where: { userId }, create: { userId }, update: {} });
  const acquire = () => {
    const now = new Date();
    return prisma.sheetSyncState.updateMany({
      where: { userId, OR: [{ syncLockUntil: null }, { syncLockUntil: { lt: now } }] },
      data: { syncLockUntil: new Date(now.getTime() + LOCK_MS), dirty: false },
    });
  };
  if ((await acquire()).count === 0) {
    await prisma.sheetSyncState.update({ where: { userId }, data: { dirty: true } });
    if ((await acquire()).count === 0) {
      return { status: 'skipped', message: 'A sync is already running; this change will be included in it', at };
    }
  }

  let result: SyncResult;
  try {
    for (let pass = 0; ; pass++) {
      result = await syncOnce(userId, client, sheetId);
      const released = await prisma.sheetSyncState.updateMany({ where: { userId, dirty: false }, data: { syncLockUntil: null } });
      if (released.count === 1 || pass >= 4) break;
      await prisma.sheetSyncState.update({ where: { userId }, data: { dirty: false, syncLockUntil: new Date(Date.now() + LOCK_MS) } });
    }
  } finally {
    await prisma.sheetSyncState.update({ where: { userId }, data: { syncLockUntil: null } }).catch(() => {});
  }
  return result!;
}

async function syncOnce(userId: string, client: sheets_v4.Sheets, sheetId: string): Promise<SyncResult> {
  const at = new Date().toISOString();
  let result: SyncResult;
  let baselines: { inventory: Cell[][]; sales: Cell[][] } | null = null;
  try {
    const state = await prisma.sheetSyncState.findUnique({ where: { userId } });
    await ensureTabs(client, sheetId, Object.keys(HEADERS));
    const [sheetInv, sheetSales] = await Promise.all([readTab(client, sheetId, TABS.inventory), readTab(client, sheetId, TABS.sales)]);

    // Without a baseline there's no way to tell edits from stale values: first sync only writes.
    const pulled = state?.inventoryBaseline ? await pullSheetEdits(userId, sheetInv, sheetSales, state) : null;
    if (pulled?.changed) {
      const { recordValueSnapshot } = await import('./ledgerService');
      await recordValueSnapshot(prisma, userId);
    }

    const ledger = await loadLedger(prisma, userId);
    baselines = { inventory: inventoryRows(ledger), sales: salesRows(ledger) };
    await rewriteTab(client, sheetId, TABS.inventory, baselines.inventory, pulled?.keepRows.inventory);
    await rewriteTab(client, sheetId, TABS.sales, baselines.sales, pulled?.keepRows.sales);
    await upsertMonthlySummaryRow(client, sheetId, collectionValues(ledger));
    await writeMoneyTabs(client, sheetId, userId, ledger);

    const parts = [`Synced ${baselines.inventory.length} cards and ${baselines.sales.length} sales/trades`];
    if (pulled) {
      if (pulled.applied.length) parts.push(`${pulled.applied.length} edit(s) from the Sheet applied`);
      if (pulled.added.length) parts.push(`${pulled.added.length} row(s) from the Sheet added`);
      if (pulled.rejected.length) parts.push(`${pulled.rejected.length} rejected`);
      if (pulled.conflicts.length) parts.push(`${pulled.conflicts.length} conflict(s), app value kept`);
    }
    result = {
      status: 'ok',
      message: parts.join(' · '),
      at,
      ...(pulled && { pulled: { applied: pulled.applied, added: pulled.added, rejected: pulled.rejected, conflicts: pulled.conflicts } }),
    };
  } catch (error) {
    result = { status: 'error', message: describeGoogleError(error), at };
    baselines = null; // the Sheet may be half-written; keep the old baseline
    console.warn('[googleSheets] sync failed:', result.message);
  }

  try {
    await prisma.sheetSyncState.upsert({
      where: { userId },
      create: {
        userId, lastStatus: result.status, lastError: result.status === 'error' ? result.message : null,
        lastResult: result as object, ...(result.status === 'ok' && { lastSyncedAt: new Date(at) }),
        ...(baselines && { inventoryBaseline: baselines.inventory, salesBaseline: baselines.sales }),
      },
      update: {
        lastStatus: result.status, lastError: result.status === 'error' ? result.message : null, lastResult: result as object,
        ...(result.status === 'ok' && { lastSyncedAt: new Date(at) }),
        ...(baselines && { inventoryBaseline: baselines.inventory, salesBaseline: baselines.sales }),
      },
    });
  } catch (e) {
    console.warn('[googleSheets] could not save sync state:', e instanceof Error ? e.message : e);
  }
  return result;
}

const serviceAccountEmail = () => {
  try {
    return googleCredentials()?.email ?? 'the service account email';
  } catch {
    return 'the service account email';
  }
};

/** Turn Google API failures into something actionable. */
function describeGoogleError(error: unknown): string {
  const e = error as { code?: number; message?: string; response?: { status?: number } };
  const status = e?.response?.status ?? e?.code;
  const msg = e?.message ?? String(error);
  if (/DECODER|PEM|private key|asn1|error:1E08010C/i.test(msg)) {
    return 'Google rejected the private key. Easiest fix: in Vercel, paste the whole downloaded JSON key file into a GOOGLE_SERVICE_ACCOUNT_JSON variable (from { to }), then redeploy.';
  }
  if (/invalid_grant|account not found/i.test(msg)) return `Google rejected the service account credentials (${msg}). Check GOOGLE_SERVICE_ACCOUNT_EMAIL and the key.`;
  if (status === 403 || /permission|does not have permission/i.test(msg)) {
    return `No access to the Sheet. Share it with ${serviceAccountEmail()} as an Editor, and make sure the Google Sheets API is enabled.`;
  }
  if (status === 404 || /not found|Requested entity was not found/i.test(msg)) return "Sheet not found. Check GOOGLE_SHEET_ID (the part of the Sheet's URL between /d/ and /edit).";
  return `Google Sheets error: ${msg}`;
}

/** Latest stored sync outcome, plus current config problems, for the UI. */
export async function sheetSyncStatus(userId: string) {
  const state = await prisma.sheetSyncState.findUnique({
    where: { userId },
    select: { lastSyncedAt: true, lastStatus: true, lastError: true, lastResult: true },
  });
  return {
    configured: sheetsConfigProblems(userId).length === 0,
    problems: sheetsConfigProblems(userId),
    sheetUrl: envValue('GOOGLE_SHEET_ID') ? `https://docs.google.com/spreadsheets/d/${envValue('GOOGLE_SHEET_ID')}/edit` : null,
    ...state,
  };
}
