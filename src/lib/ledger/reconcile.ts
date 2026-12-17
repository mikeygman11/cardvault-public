import { TRADE_KEYWORDS } from './constants';
import { round2 } from './types';
import type { ClCollectionRow, ClSoldRow } from './cardLadder';
import type { Collection, DisposalType, Ledger, LedgerCard } from './types';

/**
 * Diff today's Card Ladder downloads against the ledger and propose changes
 * for the user to approve. Nothing here writes; the apply step does.
 *
 * Feed it ALL of the day's exports together (PC collection, Business
 * collection, and their sold lists): a card is only "missing" if it appears
 * in none of them, so a card that sits in the other portfolio shows up as a
 * PC/Business conflict instead of looking sold.
 *
 * Matching, strongest first (each holding matches at most one row):
 *   1. graded cert #
 *   2. card name + date acquired + cost basis   (card_pl's dedup key)
 *   3. card name + date acquired                (cost differs → proposed as a field change)
 *   4. unique normalized name + total cost + market value, even if dates differ
 *
 * Manual-only fields are never proposed for change: sale/trade type,
 * acquisition type, tax fields, cash paid/received, show assignment.
 * PC/Business conflicts default OFF — the user decides each one.
 */

export interface ReconcileFile<R> {
  fileName: string;
  collection: Collection;
  rows: R[];
}

type Base = { id: string; file: string };
export type ReconcileItem =
  | (Base & { type: 'add'; defaultOn: true; collection: Collection; row: ClCollectionRow })
  | (Base & { type: 'review'; defaultOn: false; cardId: number; label: string; reason: string })
  | (Base & { type: 'reprice'; defaultOn: true; cardId: number; label: string; from: number | null; to: number })
  | (Base & {
      type: 'field'; defaultOn: boolean; cardId: number; label: string;
      field: 'quantity' | 'costBasis' | 'condition' | 'gradedCert' | 'population'; from: string | number | null; to: string | number | null;
    })
  | (Base & { type: 'conflict'; defaultOn: false; cardId: number; label: string; from: Collection; to: Collection })
  | (Base & { type: 'markSold'; defaultOn: true; cardId: number; label: string; sold: ClSoldRow; disposalType: DisposalType })
  | (Base & { type: 'missing'; defaultOn: false; cardId: number; label: string; collection: Collection; costBasis: number; currentValue: number | null })
  | (Base & { type: 'createSold'; defaultOn: true; collection: Collection; sold: ClSoldRow; disposalType: DisposalType })
  | (Base & { type: 'alreadyDisposed'; defaultOn: false; cardId: number; label: string; status: string; row: ClCollectionRow });

export type ItemType = ReconcileItem['type'];

export interface ReconcileSummary {
  files: { fileName: string; kind: 'collection' | 'sold'; collection: Collection; rows: number }[];
  matched: number;
  matchedByCert: number;
  matchedByKey: number;
  matchedByNameDate: number;
  matchedByValue: number;
  duplicates: { fileName: string; original: string }[];
  counts: Record<ItemType, number>;
  /** Card Ladder vs ledger market value, per collection covered by an uploaded collection file. */
  value: { collection: Collection; cardLadder: number; ledger: number }[];
}

const cents = (n: number) => Math.round(n * 100);
const norm = (s: string) => s.trim().toLowerCase();
const keyFull = (name: string, date: string | null, basis: number) => `${norm(name)}|${date ?? ''}|${cents(basis)}`;
const keyNameDate = (name: string, date: string | null) => `${norm(name)}|${date ?? ''}`;
const label = (c: LedgerCard) => `#${c.id} ${c.cardName}`;

type Matchable = { cardName: string; dateAcquired: string | null; costBasis: number; gradedCert: string | null };

// Compare entire exports as multisets. Browser suffixes, row order and object
// key order (JSONB) can change. Two copies within one export must stay two.
export function uniqueExports<T extends { fileName: string; rows: object[] }>(files: T[]) {
  const seen = new Map<string, string>();
  const duplicates: ReconcileSummary['duplicates'] = [];
  const unique = files.filter(f => {
    if (!f.rows.length) return true;
    const key = JSON.stringify(f.rows.map(r =>
      JSON.stringify(Object.keys(r).filter(k => k !== 'row').sort().map(k => [k, r[k as keyof typeof r]]))
    ).sort());
    const original = seen.get(key);
    if (original !== undefined) {
      duplicates.push({ fileName: f.fileName, original });
      return false;
    }
    seen.set(key, f.fileName);
    return true;
  });
  return { unique, duplicates };
}

const tidy = (s: string) => norm(s).normalize('NFKC').replace(/[‐‑–—,#-]+/g, ' ').replace(/\s+/g, ' ').trim();
const cert = (s: string | null) => s ? norm(s).replace(/\s+/g, '') : '';
const compatible = (r: Matchable, c: LedgerCard) => !cert(r.gradedCert) || !cert(c.gradedCert) || cert(r.gradedCert) === cert(c.gradedCert);
const valueKey = (r: Matchable & { currentValue: number | null }) =>
  r.currentValue === null || r.currentValue <= 0 || r.costBasis <= 0 ? null :
    JSON.stringify([tidy(r.cardName), cents(r.costBasis), cents(r.currentValue)]);

/** Which collection an export most likely is, by how many rows match each side's cards. */
export function detectCollection(ledger: Ledger, rows: Matchable[], opts: { disposed?: boolean } = {}) {
  const score = { PC: 0, BUSINESS: 0 } as Record<Collection, number>;
  const byKey = new Map<string, Collection>();
  const byCert = new Map<string, Collection>();
  for (const c of ledger.cards) {
    if ((c.status === 'HOLDING') === !!opts.disposed) continue;
    byKey.set(keyFull(c.cardName, c.dateAcquired, c.costBasis), c.collection);
    if (c.gradedCert) byCert.set(cert(c.gradedCert), c.collection);
  }
  for (const r of rows) {
    const hit = (r.gradedCert && byCert.get(cert(r.gradedCert))) || byKey.get(keyFull(r.cardName, r.dateAcquired, r.costBasis));
    if (hit) score[hit] += 1;
  }
  const total = score.PC + score.BUSINESS;
  // No overlap at all: a small file is more likely the PC portfolio (≈234 rows vs 400+).
  const guess: Collection = total === 0 ? (rows.length < 300 ? 'PC' : 'BUSINESS') : score.PC > score.BUSINESS ? 'PC' : 'BUSINESS';
  return { guess, score, confidence: total === 0 ? 0 : Math.max(score.PC, score.BUSINESS) / total };
}

class Matcher {
  private used = new Set<number>();
  private byCert = new Map<string, LedgerCard[]>();
  private byKey = new Map<string, LedgerCard[]>();
  private byNameDate = new Map<string, LedgerCard[]>();
  private byValue = new Map<string, LedgerCard[]>();

  constructor(cards: LedgerCard[]) {
    const push = (m: Map<string, LedgerCard[]>, k: string, c: LedgerCard) => m.set(k, [...(m.get(k) ?? []), c]);
    for (const c of cards) {
      if (c.gradedCert) push(this.byCert, cert(c.gradedCert), c);
      const k = valueKey(c);
      if (k) push(this.byValue, k, c);
      push(this.byKey, keyFull(c.cardName, c.dateAcquired, c.costBasis), c);
      push(this.byNameDate, keyNameDate(c.cardName, c.dateAcquired), c);
    }
  }

  candidates(r: ClCollectionRow) {
    const key = valueKey(r);
    return key ? (this.byValue.get(key) ?? []).filter(c => compatible(r, c) && c.quantity === r.quantity &&
      (!c.condition || !r.condition || tidy(c.condition) === tidy(r.condition)) &&
      (!c.number || !r.number || tidy(c.number) === tidy(r.number)) &&
      (!c.year || !r.year || c.year === r.year)) : [];
  }

  // Reserve every cert match before any weaker row can take its card.
  matchRows<R extends ClCollectionRow | ClSoldRow>(rows: R[]) {
    const matches = new Map<R, { card: LedgerCard; how: 'cert' | 'key' | 'nameDate' | 'value' }>();
    for (const how of ['cert', 'key', 'nameDate', 'value'] as const) {
      for (const r of rows) {
        if (matches.has(r)) continue;
        const list = how === 'cert' ? this.byCert.get(cert(r.gradedCert)) :
          how === 'key' ? this.byKey.get(keyFull(r.cardName, r.dateAcquired, r.costBasis)) :
          how === 'nameDate' ? this.byNameDate.get(keyNameDate(r.cardName, r.dateAcquired)) :
          'currentValue' in r ? this.candidates(r) : [];
        const available = list?.filter(c => !this.used.has(c.id) && compatible(r, c));
        if (!available?.length || (how === 'value' && available.length !== 1)) continue;
        const card = available.find(c => 'currentValue' in r && r.currentValue !== null && c.currentValue !== null &&
          cents(r.currentValue) === cents(c.currentValue)) ?? available[0];
        this.used.add(card.id);
        matches.set(r, { card, how });
      }
    }
    return matches;
  }

  byCertificate(r: Matchable) {
    return this.byCert.get(cert(r.gradedCert))?.[0];
  }

  isUsed(id: number) {
    return this.used.has(id);
  }
}

const disposalTypeFor = (notes: string | null): DisposalType => (notes && TRADE_KEYWORDS.test(notes) ? 'TRADE' : 'SALE');

export function reconcile(
  ledger: Ledger,
  input: { collections?: ReconcileFile<ClCollectionRow>[]; sold?: ReconcileFile<ClSoldRow>[] }
) {
  const { unique: collections, duplicates: repeatedCollections } = uniqueExports(input.collections ?? []);
  const { unique: sold, duplicates: repeatedSold } = uniqueExports(input.sold ?? []);
  const items: ReconcileItem[] = [];
  const stats = { matched: 0, matchedByCert: 0, matchedByKey: 0, matchedByNameDate: 0, matchedByValue: 0 };
  const matches: { cardId: number; label: string; how: string; cost: number; value: number | null }[] = [];

  const holdings = ledger.cards.filter((c) => c.status === 'HOLDING');
  const matcher = new Matcher(holdings);
  const disposed = ledger.cards.filter(c => c.status !== 'HOLDING');
  const disposedByKey = new Map(disposed.map(c => [keyFull(c.cardName, c.dateAcquired, c.costBasis), c]));
  const disposedByCert = new Map(disposed.filter(c => c.gradedCert).map(c => [cert(c.gradedCert), c]));
  const previous = (r: Matchable) => {
    const c = disposedByCert.get(cert(r.gradedCert)) ?? disposedByKey.get(keyFull(r.cardName, r.dateAcquired, r.costBasis));
    return c && compatible(r, c) ? c : undefined;
  };
  const heldMatches = matcher.matchRows(collections.flatMap(f => f.rows));

  for (const f of collections) {
    for (const r of f.rows) {
      const m = heldMatches.get(r);
      if (!m) {
        const disposed = previous(r);
        const candidate = matcher.byCertificate(r) ?? matcher.candidates(r)[0];
        if (disposed) {
          items.push({ id: `alreadyDisposed:${f.fileName}:${r.row}`, file: f.fileName, type: 'alreadyDisposed', defaultOn: false, cardId: disposed.id, label: label(disposed), status: disposed.status, row: r });
        } else if (candidate) {
          items.push({ id: `review:${f.fileName}:${r.row}`, file: f.fileName, type: 'review', defaultOn: false, cardId: candidate.id, label: label(candidate),
            reason: matcher.byCertificate(r) ? 'Repeated certificate number' : 'Name, cost and value match another copy' });
        } else {
          items.push({ id: `add:${f.fileName}:${r.row}`, file: f.fileName, type: 'add', defaultOn: true, collection: f.collection, row: r });
        }
        continue;
      }
      const c = m.card;
      matches.push({ cardId: c.id, label: label(c), how: m.how, cost: c.costBasis, value: c.currentValue });
      stats.matched += 1;
      if (m.how === 'cert') stats.matchedByCert += 1;
      else if (m.how === 'key') stats.matchedByKey += 1;
      else if (m.how === 'value') stats.matchedByValue += 1;
      else stats.matchedByNameDate += 1;

      if (c.collection !== f.collection) {
        items.push({ id: `conflict:${c.id}`, file: f.fileName, type: 'conflict', defaultOn: false, cardId: c.id, label: label(c), from: c.collection, to: f.collection });
      }
      if (r.currentValue !== null && (c.currentValue === null || cents(c.currentValue) !== cents(r.currentValue))) {
        items.push({ id: `reprice:${c.id}`, file: f.fileName, type: 'reprice', defaultOn: true, cardId: c.id, label: label(c), from: c.currentValue, to: r.currentValue });
      }
      const field = (fld: Extract<ReconcileItem, { type: 'field' }>['field'], from: string | number | null, to: string | number | null, fillOnly = false) => {
        if (to === null || to === '' || from === to) return;
        // Filling a blank is safe (on by default); overwriting a value you set is your call (off).
        const fill = from === null || from === '';
        if (fillOnly && !fill) return;
        items.push({ id: `field:${c.id}:${fld}`, file: f.fileName, type: 'field', defaultOn: fill, cardId: c.id, label: label(c), field: fld, from, to });
      };
      field('quantity', c.quantity, r.quantity);
      if (cents(c.costBasis) !== cents(r.costBasis)) field('costBasis', c.costBasis, r.costBasis);
      field('condition', c.condition, r.condition);
      field('gradedCert', c.gradedCert, r.gradedCert, true);
      field('population', c.population, r.population);
    }
  }

  // Sold exports: match holdings not already claimed by a collection row.
  const cardById = new Map(ledger.cards.map((c) => [c.id, c]));
  const existingDisposals = new Set(
    ledger.disposals.map((d) => `${norm(cardById.get(d.cardId)?.cardName ?? '')}|${d.date}|${cents(d.proceeds)}`)
  );
  const outstanding = sold.map(f => ({ ...f, rows: f.rows.filter(s =>
    !existingDisposals.has(`${norm(s.cardName)}|${s.dateSold ?? ''}|${cents(s.soldPrice)}`) &&
    !disposedByCert.has(cert(s.gradedCert))) }));
  const soldMatches = matcher.matchRows(outstanding.flatMap(f => f.rows));
  for (const f of outstanding) {
    for (const s of f.rows) {
      const m = soldMatches.get(s);
      const candidate = matcher.byCertificate(s);
      if (m) {
        items.push({ id: `markSold:${m.card.id}`, file: f.fileName, type: 'markSold', defaultOn: true, cardId: m.card.id, label: label(m.card), sold: s, disposalType: disposalTypeFor(s.notes) });
      } else if (candidate) {
        items.push({ id: `review:${f.fileName}:${s.row}`, file: f.fileName, type: 'review', defaultOn: false,
          cardId: candidate.id, label: label(candidate), reason: 'Certificate already matched another row' });
      } else if (!previous(s)) {
        items.push({ id: `createSold:${f.fileName}:${s.row}`, file: f.fileName, type: 'createSold', defaultOn: true, collection: f.collection, sold: s, disposalType: disposalTypeFor(s.notes) });
      }
    }
  }

  // Holdings no uploaded file accounts for — only for collections whose collection export was uploaded.
  const covered = new Set(collections.map((f) => f.collection));
  for (const c of holdings) {
    if (!covered.has(c.collection) || matcher.isUsed(c.id)) continue;
    items.push({ id: `missing:${c.id}`, file: '', type: 'missing', defaultOn: false, cardId: c.id, label: label(c), collection: c.collection, costBasis: c.costBasis, currentValue: c.currentValue });
  }

  const counts: Record<ItemType, number> = { add: 0, reprice: 0, field: 0, conflict: 0, markSold: 0, missing: 0, createSold: 0, alreadyDisposed: 0, review: 0 };
  for (const i of items) counts[i.type] += 1;

  return {
    items, matches,
    summary: {
      duplicates: [...repeatedCollections, ...repeatedSold],
      files: [
        ...collections.map((f) => ({ fileName: f.fileName, kind: 'collection' as const, collection: f.collection, rows: f.rows.length })),
        ...sold.map((f) => ({ fileName: f.fileName, kind: 'sold' as const, collection: f.collection, rows: f.rows.length })),
      ],
      ...stats,
      counts,
      value: Array.from(covered).map((collection) => ({
        collection,
        cardLadder: round2(collections.filter((f) => f.collection === collection).flatMap((f) => f.rows).reduce((s, r) => s + (r.currentValue ?? 0), 0)),
        ledger: round2(holdings.filter((c) => c.collection === collection).reduce((s, c) => s + (c.currentValue ?? 0), 0)),
      })),
    },
  };
}
