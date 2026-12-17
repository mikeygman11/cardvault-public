import { isPlatformVenue } from './constants';
import { round2 } from './types';
import type { Ledger, LedgerShow, Ymd } from './types';

/**
 * Two-way Google Sheet sync, pure part.
 *
 * Every sync: read the Sheet, compare each editable cell with the BASELINE
 * (exactly what the app last wrote). A cell that differs is a user edit in
 * the Sheet. If the app's current value ALSO moved off the baseline, both
 * sides changed: the app wins and the edit is reported as a conflict.
 * Rows with a blank key column are new rows typed into the Sheet.
 * Columns are matched by header name, so reordering columns is harmless.
 */

export type Cell = string | number;
export type Kind =
  | 'key' | 'text' | 'requiredText' | 'money' | 'moneyOrNull' | 'int' | 'date'
  | 'collection' | 'acqType' | 'saleType' | 'remitter' | 'show' | 'auto';

export interface ColumnSpec {
  header: string;
  kind: Kind;
  /** Ledger field the column edits (CardPatch / DisposalPatch key). */
  field?: string;
}

export const INVENTORY_COLUMNS: ColumnSpec[] = [
  { header: 'Card #', kind: 'key' },
  { header: 'Collection', kind: 'collection', field: 'collection' },
  { header: 'Card', kind: 'requiredText', field: 'cardName' },
  { header: 'Player', kind: 'text', field: 'subject' },
  { header: 'Year', kind: 'text', field: 'year' },
  { header: 'Set', kind: 'text', field: 'setName' },
  { header: 'Variation', kind: 'text', field: 'variation' },
  { header: 'Number', kind: 'text', field: 'number' },
  { header: 'Category', kind: 'text', field: 'category' },
  { header: 'Condition', kind: 'text', field: 'condition' },
  { header: 'Cert #', kind: 'text', field: 'gradedCert' },
  { header: 'Qty', kind: 'int', field: 'quantity' },
  { header: 'Acquired', kind: 'date', field: 'dateAcquired' },
  { header: 'Acquired Via', kind: 'acqType', field: 'acquisitionType' },
  { header: 'Cost Basis', kind: 'money', field: 'costBasis' },
  { header: 'Current Value', kind: 'moneyOrNull', field: 'currentValue' },
  { header: 'Unrealized Gain (auto)', kind: 'auto' },
  { header: 'Location', kind: 'text', field: 'location' },
  { header: 'Notes', kind: 'text', field: 'notes' },
];

export const SALES_COLUMNS: ColumnSpec[] = [
  { header: 'Sale #', kind: 'key' },
  { header: 'Date', kind: 'date', field: 'date' },
  { header: 'Card #', kind: 'auto' }, // read only for NEW sale rows
  { header: 'Card (auto)', kind: 'auto' },
  { header: 'Collection (auto)', kind: 'auto' },
  { header: 'Type', kind: 'saleType', field: 'type' },
  { header: 'Proceeds', kind: 'money', field: 'proceeds' },
  { header: 'Cost Basis (auto)', kind: 'auto' },
  { header: 'Realized P&L (auto)', kind: 'auto' },
  { header: 'Venue', kind: 'text', field: 'venue' },
  { header: 'Show', kind: 'show', field: 'showId' },
  { header: 'Payment Method', kind: 'text', field: 'paymentMethod' },
  { header: 'Sales Tax', kind: 'moneyOrNull', field: 'salesTax' },
  { header: 'Tax Remitted By', kind: 'remitter', field: 'taxRemittedBy' },
  { header: 'Cash Paid', kind: 'moneyOrNull', field: 'cashPaid' },
  { header: 'Cash Received', kind: 'moneyOrNull', field: 'cashReceived' },
  { header: 'Counterparty', kind: 'text', field: 'counterparty' },
  { header: 'Notes', kind: 'text', field: 'notes' },
];

export const isEditable = (c: ColumnSpec) => c.kind !== 'key' && c.kind !== 'auto';

// ── rows the app writes ───────────────────────────────────────────────────

const opt = (v: string | number | null | undefined): Cell => (v === null || v === undefined ? '' : v);

export function inventoryRows(l: Ledger): Cell[][] {
  return l.cards
    .filter((c) => c.status === 'HOLDING')
    .sort((a, b) => a.id - b.id)
    .map((c) => [
      c.id, c.collection === 'PC' ? 'PC' : 'Business', c.cardName, opt(c.subject), opt(c.year), opt(c.setName),
      opt(c.variation), opt(c.number), opt(c.category), opt(c.condition), opt(c.gradedCert), c.quantity,
      opt(c.dateAcquired), c.acquisitionType === 'TRADE_IN' ? 'Trade' : 'Purchase', c.costBasis, opt(c.currentValue),
      c.currentValue === null ? '' : round2(c.currentValue - c.costBasis), opt(c.location), opt(c.notes),
    ]);
}

export function salesRows(l: Ledger): Cell[][] {
  const cards = new Map(l.cards.map((c) => [c.id, c]));
  const shows = new Map(l.shows.map((s) => [s.id, s.name]));
  return [...l.disposals]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((d) => {
      const c = cards.get(d.cardId);
      return [
        d.id, d.date, d.cardId, c?.cardName ?? '', c?.collection === 'PC' ? 'PC' : 'Business',
        d.type === 'SALE' ? 'Cash Sale' : 'Trade', d.proceeds, d.costBasis, d.realizedPl, opt(d.venue),
        d.showId === null ? '' : shows.get(d.showId) ?? '', opt(d.paymentMethod), opt(d.salesTax),
        d.taxRemittedBy === 'PLATFORM' ? 'Platform' : d.taxRemittedBy === 'ME' ? 'Me' : '',
        opt(d.cashPaid), opt(d.cashReceived), opt(d.counterparty), opt(d.notes),
      ];
    });
}

// ── reading what's in the Sheet ───────────────────────────────────────────

/** Comparable form of a cell: numbers to 2dp, trimmed text, blanks as ''. */
export function norm(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(round2(v));
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v).trim();
}

/** Google Sheets date serial (days since 1899-12-30) → YYYY-MM-DD. */
export function serialToYmd(serial: number): Ymd {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

export class SheetValueError extends Error {}

const money = (v: unknown, what: string): number => {
  if (typeof v === 'number') return round2(v);
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[()]/g, ''));
  if (s === '' || !Number.isFinite(n)) throw new SheetValueError(`${what}: "${v}" isn't an amount`);
  return round2(neg ? -n : n);
};

/** Parse one cell typed into the Sheet into the ledger value for its column. */
export function parseCell(kind: Kind, raw: unknown, header: string, shows: LedgerShow[]): unknown {
  const s = norm(raw);
  switch (kind) {
    case 'text':
      return s === '' ? null : s;
    case 'requiredText':
      if (s === '') throw new SheetValueError(`${header} can't be blank`);
      return s;
    case 'money':
      if (s === '') throw new SheetValueError(`${header} can't be blank`);
      return money(raw, header);
    case 'moneyOrNull':
      return s === '' ? null : money(raw, header);
    case 'int': {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 1) throw new SheetValueError(`${header}: "${s}" must be a whole number of 1 or more`);
      return n;
    }
    case 'date': {
      if (s === '') return null;
      if (typeof raw === 'number') return serialToYmd(raw);
      const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
      throw new SheetValueError(`${header}: "${s}" isn't a date (use YYYY-MM-DD)`);
    }
    case 'collection':
      if (/^pc|personal/i.test(s)) return 'PC';
      if (/^bus|flip|inv/i.test(s)) return 'BUSINESS';
      throw new SheetValueError(`${header}: "${s}" must be PC or Business`);
    case 'acqType':
      if (/trade/i.test(s)) return 'TRADE_IN';
      if (/purch|buy|cash|^$/i.test(s)) return 'PURCHASE';
      throw new SheetValueError(`${header}: "${s}" must be Purchase or Trade`);
    case 'saleType':
      if (/trade/i.test(s)) return 'TRADE';
      if (/sale|cash|sold|^$/i.test(s)) return 'SALE';
      throw new SheetValueError(`${header}: "${s}" must be Cash Sale or Trade`);
    case 'remitter':
      if (s === '') return null;
      if (/platform/i.test(s) || isPlatformVenue(s)) return 'PLATFORM';
      if (/^(me|mine|self|direct|cash)$/i.test(s)) return 'ME';
      throw new SheetValueError(`${header}: "${s}" must be Platform or Me`);
    case 'show': {
      if (s === '') return null;
      const show = shows.find((x) => x.name.toLowerCase() === s.toLowerCase());
      if (!show) throw new SheetValueError(`${header}: no show named "${s}" (add it on the Shows page first)`);
      return show.id;
    }
    default:
      return undefined;
  }
}

export interface CellEdit {
  id: number;
  header: string;
  field: string;
  kind: Kind;
  raw: unknown;
  from: string;
  to: string;
}

export interface CellConflict {
  id: number;
  header: string;
  sheet: string;
  app: string;
}

export interface SheetDiff {
  edits: CellEdit[];
  conflicts: CellConflict[];
  /** Rows with a blank key, as header → raw value. */
  newRows: Record<string, unknown>[];
}

/**
 * @param sheet   the tab as read (row 0 = header), UNFORMATTED values
 * @param baseline rows the app last wrote, in `columns` order (no header)
 * @param current  rows as the app would write them now, in `columns` order
 */
export function diffSheet(columns: ColumnSpec[], sheet: unknown[][], baseline: Cell[][], current: Cell[][]): SheetDiff {
  const out: SheetDiff = { edits: [], conflicts: [], newRows: [] };
  if (sheet.length === 0) return out;
  const header = sheet[0].map((h) => norm(h));
  const pos = new Map(columns.map((c, i) => [i, header.indexOf(c.header)]));
  const keyCol = pos.get(0)!;
  if (keyCol < 0) return out; // key column missing: can't match rows safely

  const byId = (rows: Cell[][]) => new Map(rows.map((r) => [Number(r[0]), r]));
  const base = byId(baseline);
  const now = byId(current);

  for (const row of sheet.slice(1)) {
    const key = norm(row[keyCol]);
    if (key === '') {
      const obj: Record<string, unknown> = {};
      let any = false;
      columns.forEach((c, i) => {
        const p = pos.get(i)!;
        if (p < 0) return;
        obj[c.header] = row[p];
        if (norm(row[p]) !== '') any = true;
      });
      if (any) out.newRows.push(obj);
      continue;
    }
    const id = Number(key);
    const b = base.get(id);
    const c = now.get(id);
    if (!b || !c) continue; // not something the app wrote, or it's gone since (sold, deleted)

    columns.forEach((col, i) => {
      if (!isEditable(col) || !col.field) return;
      const p = pos.get(i)!;
      if (p < 0) return;
      const sv = norm(row[p]);
      const bv = norm(b[i]);
      if (sv === bv) return;
      const cv = norm(c[i]);
      if (cv !== bv) out.conflicts.push({ id, header: col.header, sheet: sv, app: cv });
      else out.edits.push({ id, header: col.header, field: col.field, kind: col.kind, raw: row[p], from: bv, to: sv });
    });
  }
  return out;
}
