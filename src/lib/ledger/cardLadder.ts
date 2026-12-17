import Papa from 'papaparse';
import { round2 } from './types';
import type { Ymd } from './types';

/**
 * Card Ladder CSV exports ("Collection - Card Ladder (NN).csv" and
 * "Sold - Card Ladder (NN).csv"). The (NN) is just the browser's download
 * counter — never use it to tell files apart; use the content.
 *
 * Money follows card_pl's convention: cost basis = Investment × Quantity
 * (Investment is per card); Current Value is taken as the lot's value as-is.
 */

export interface ClCard {
  row: number; // 1-based data row in the file, for display
  cardName: string;
  subject: string | null;
  year: string | null;
  setName: string | null;
  variation: string | null;
  number: string | null;
  category: string | null;
  condition: string | null;
  quantity: number;
  dateAcquired: Ymd | null;
  costBasis: number;
  gradedCert: string | null;
  population: string | null;
  notes: string | null;
}

export interface ClCollectionRow extends ClCard {
  currentValue: number | null;
}

export interface ClSoldRow extends ClCard {
  dateSold: Ymd | null;
  soldPrice: number;
  profit: number | null;
}

export type ClExport =
  | { kind: 'collection'; rows: ClCollectionRow[]; skipped: number }
  | { kind: 'sold'; rows: ClSoldRow[]; skipped: number };

export class CardLadderParseError extends Error {}

const money = (s: string | undefined): number => {
  const v = (s ?? '').replace(/[$,\s]/g, '');
  if (!v || v === '-') return 0;
  const neg = /^\(.*\)$/.test(v);
  const n = Number(v.replace(/[()]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : 0;
};

/** Card Ladder dates are MM/DD/YYYY; pass ISO through. */
export function clDate(s: string | undefined): Ymd | null {
  const v = (s ?? '').trim();
  if (!v) return null;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

const blank = (s: string | undefined) => {
  const v = (s ?? '').trim();
  return v ? v : null;
};

export function parseCardLadder(csvText: string): ClExport {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^﻿/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });
  const headers = parsed.meta.fields ?? [];
  const has = (h: string) => headers.includes(h);
  if (!has('Card') || !has('Investment') || !has('Date Purchased')) {
    throw new CardLadderParseError(
      "This doesn't look like a Card Ladder export (expected Card, Investment and Date Purchased columns)."
    );
  }
  const kind = has('Date Sold') ? 'sold' : has('Current Value') ? 'collection' : null;
  if (!kind) throw new CardLadderParseError('Card Ladder file has neither a Current Value nor a Date Sold column.');

  let skipped = 0;
  const base = (r: Record<string, string>, i: number): ClCard | null => {
    const cardName = (r['Card'] ?? '').trim();
    if (!cardName) {
      skipped += 1;
      return null;
    }
    const quantity = Math.max(1, parseInt(r['Quantity'] ?? '1', 10) || 1);
    return {
      row: i + 1,
      cardName,
      subject: blank(r['Subject']),
      year: blank(r['Year']),
      setName: blank(r['Set']),
      variation: blank(r['Variation']),
      number: blank(r['Number']),
      category: blank(r['Category']),
      condition: blank(r['Condition']),
      quantity,
      dateAcquired: clDate(r['Date Purchased']),
      costBasis: round2(money(r['Investment']) * quantity),
      gradedCert: blank(r['Graded Cert #']),
      population: blank(r['Population']),
      notes: blank(r['Notes']),
    };
  };

  if (kind === 'collection') {
    const rows = parsed.data.flatMap((r, i) => {
      const b = base(r, i);
      if (!b) return [];
      const cv = blank(r['Current Value']);
      return [{ ...b, currentValue: cv === null ? null : round2(money(cv)) }];
    });
    return { kind, rows, skipped };
  }
  const rows = parsed.data.flatMap((r, i) => {
    const b = base(r, i);
    if (!b) return [];
    const p = blank(r['Profit']);
    return [{ ...b, dateSold: clDate(r['Date Sold']), soldPrice: round2(money(r['Sold Price'])), profit: p === null ? null : money(p) }];
  });
  return { kind, rows, skipped };
}
