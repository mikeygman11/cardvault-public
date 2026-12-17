import { matchShow } from './shows';
import type { Ledger, LedgerCard, LedgerDisposal, LedgerExpense, LedgerShow } from './types';

/** Row shapes exactly as scripts/card_pl_export.py dumps them from card_pl.db. */
export interface CardPlCard {
  id: number;
  card_name: string;
  subject: string | null;
  year: string | number | null;
  set_name: string | null;
  variation: string | null;
  number: string | null;
  category: string | null;
  condition: string | null;
  quantity: number;
  date_acquired: string | null;
  acquisition_type: string;
  cost_basis: number;
  current_value: number | null;
  graded_cert: string | number | null;
  population: string | number | null;
  source: string | null;
  status: string;
  payment_method: string | null;
  location: string | null;
  photo_path: string | null;
  notes: string | null;
}

export interface CardPlDisposal {
  id: number;
  card_id: number;
  date: string;
  disposal_type: string;
  proceeds: number;
  cost_basis: number;
  realized_pl: number;
  counterparty: string | null;
  venue: string | null;
  payment_method: string | null;
  sales_tax: number | null;
  tax_remitted_by: string | null;
  cash_paid: number | null;
  cash_received: number | null;
  notes: string | null;
}

export interface CardPlExpense {
  id: number;
  date: string;
  category: string;
  description: string | null;
  amount: number;
  payment_method: string | null;
}

export interface CardPlExport {
  shows: { name: string; start: string; end: string }[];
  cards: CardPlCard[];
  disposals: CardPlDisposal[];
  expenses: CardPlExpense[];
}

export interface TransformReport {
  /** Cards marked sold/traded with no disposal, whose sale lives on a twin row (same card, date, basis). */
  skippedDuplicates: { id: number; cardName: string; twinId: number }[];
  /** Disposed cards with no disposal AND no twin — imported, flagged by audit. */
  orphansKept: number[];
  /** card_pl status disagreed with the disposal's type; the disposal wins. */
  statusFixed: { id: number; from: string; to: string }[];
  ambiguousShowRows: { kind: 'disposal' | 'purchase'; id: number; candidates: number[] }[];
}

const blank = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
};

const num = (v: number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

export function transformCardPl(
  data: CardPlExport,
  opts: { keepDuplicates?: boolean } = {}
): { ledger: Ledger; report: TransformReport } {
  const report: TransformReport = { skippedDuplicates: [], orphansKept: [], statusFixed: [], ambiguousShowRows: [] };

  const shows: LedgerShow[] = data.shows.map((s, i) => ({ id: i + 1, name: s.name, startDate: s.start, endDate: s.end }));

  const disposalByCard = new Map(data.disposals.map((d) => [d.card_id, d]));

  // Twin lookup for "disposed but no disposal" rows (see TransformReport.skippedDuplicates).
  const twinKey = (c: CardPlCard) => `${c.card_name}|${c.date_acquired ?? ''}|${Math.round(c.cost_basis * 100)}`;
  // Pair duplicates to twins one-for-one: two dropped rows can't share one sale
  // (that's two real copies, one of whose sale was never logged).
  const twinsByKey = new Map<string, number[]>();
  for (const c of data.cards) {
    if (!disposalByCard.has(c.id)) continue;
    const k = twinKey(c);
    twinsByKey.set(k, [...(twinsByKey.get(k) ?? []), c.id]);
  }

  const cards: LedgerCard[] = [];
  for (const c of data.cards) {
    const d = disposalByCard.get(c.id);
    let status: LedgerCard['status'];
    if (d) {
      status = d.disposal_type === 'sale' ? 'SOLD' : 'TRADED';
      const expected = status === 'SOLD' ? 'sold' : ['traded_out', 'trade_out'];
      if (!(Array.isArray(expected) ? expected.includes(c.status) : c.status === expected)) {
        report.statusFixed.push({ id: c.id, from: c.status, to: status });
      }
    } else if (c.status === 'holding') {
      status = 'HOLDING';
    } else {
      const twin = opts.keepDuplicates ? undefined : twinsByKey.get(twinKey(c))?.shift();
      if (twin !== undefined) {
        report.skippedDuplicates.push({ id: c.id, cardName: c.card_name, twinId: twin });
        continue;
      }
      status = c.status === 'sold' ? 'SOLD' : 'TRADED';
      report.orphansKept.push(c.id);
    }

    const source = blank(c.source);
    const purchaseShow =
      c.acquisition_type === 'purchase' ? matchShow(shows, c.date_acquired, source) : { showId: null, ambiguous: false, candidates: [] };
    if (purchaseShow.ambiguous) report.ambiguousShowRows.push({ kind: 'purchase', id: c.id, candidates: purchaseShow.candidates });

    cards.push({
      id: c.id,
      cardName: c.card_name,
      subject: blank(c.subject),
      year: blank(c.year),
      setName: blank(c.set_name),
      variation: blank(c.variation),
      number: blank(c.number),
      category: blank(c.category),
      condition: blank(c.condition),
      quantity: c.quantity || 1,
      dateAcquired: blank(c.date_acquired),
      acquisitionType: c.acquisition_type === 'trade_in' ? 'TRADE_IN' : 'PURCHASE',
      costBasis: Number(c.cost_basis) || 0,
      currentValue: num(c.current_value),
      gradedCert: blank(c.graded_cert),
      population: blank(c.population),
      source,
      status,
      // card_pl tags PC by location, or by a backfill source tag ending in "pc".
      collection: c.location === 'PC' || (source ?? '').endsWith('pc') ? 'PC' : 'BUSINESS',
      location: c.location && c.location !== 'PC' ? c.location : null,
      paymentMethod: blank(c.payment_method),
      notes: blank(c.notes),
      lotId: lotIdFromNotes(c.notes),
      showId: purchaseShow.showId,
    });
  }

  const importedCardIds = new Set(cards.map((c) => c.id));
  const disposals: LedgerDisposal[] = data.disposals
    .filter((d) => importedCardIds.has(d.card_id))
    .map((d) => {
      const venue = blank(d.venue);
      const show = matchShow(shows, d.date, venue);
      if (show.ambiguous) report.ambiguousShowRows.push({ kind: 'disposal', id: d.id, candidates: show.candidates });
      return {
        id: d.id,
        cardId: d.card_id,
        date: d.date,
        type: d.disposal_type === 'sale' ? 'SALE' : 'TRADE',
        proceeds: Number(d.proceeds) || 0,
        costBasis: Number(d.cost_basis) || 0,
        realizedPl: Number(d.realized_pl) || 0,
        counterparty: blank(d.counterparty),
        venue,
        paymentMethod: blank(d.payment_method),
        salesTax: num(d.sales_tax),
        taxRemittedBy: d.tax_remitted_by === 'Platform' ? 'PLATFORM' : d.tax_remitted_by === 'Me' ? 'ME' : null,
        cashPaid: num(d.cash_paid),
        cashReceived: num(d.cash_received),
        notes: blank(d.notes),
        showId: show.showId,
      };
    });

  const expenses: LedgerExpense[] = data.expenses.map((e) => ({
    id: e.id,
    date: e.date,
    category: e.category || 'supplies',
    description: blank(e.description),
    amount: Number(e.amount) || 0,
    paymentMethod: blank(e.payment_method),
    // Text only: a supplies purchase isn't a show expense just because of its date.
    showId: matchShow(shows, null, e.description).showId,
  }));

  return { ledger: { cards, disposals, expenses, shows }, report };
}

/** card_pl /buy_lot tags notes with "[LOT-<epoch>]". */
function lotIdFromNotes(notes: string | null): string | null {
  const m = notes?.match(/\[LOT-(\d+)\]/);
  return m ? `LOT-${m[1]}` : null;
}
