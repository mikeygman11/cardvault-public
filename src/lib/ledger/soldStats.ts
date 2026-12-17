import { round2 } from './types';
import type { ClSoldRow } from './cardLadder';

/** Runs arrive newest first. A General-only refresh must retain the last PC export. */
export function latestByPortfolio(runs: { id: number; summary: unknown }[], kind: 'sold' | 'collection') {
  const selected = new Map<string, number>();
  for (const run of runs) {
    const files = (run.summary as { files?: { kind: string; collection: string }[] } | null)?.files ?? [];
    for (const f of files) {
      if (f.kind === kind && (f.collection === 'PC' || f.collection === 'BUSINESS') && !selected.has(f.collection)) {
        selected.set(f.collection, run.id);
      }
    }
    if (selected.size === 2) break;
  }
  return selected;
}

type Sale = Pick<ClSoldRow, 'soldPrice' | 'costBasis' | 'profit' | 'quantity' | 'dateSold'>;

export function collectionStats(files: { kind: string; rows: { currentValue: number | null }[] }[]) {
  const collections = files.filter(f => f.kind === 'collection');
  if (!collections.length) return null;
  const rows = collections.flatMap(f => f.rows);
  return {
    count: rows.length,
    value: round2(rows.reduce((sum, row) => sum + (row.currentValue ?? 0), 0)),
    unpriced: rows.filter(row => !row.currentValue).length,
  };
}

export function soldStats(files: { kind: string; rows: Sale[] }[]) {
  const sold = files.filter(f => f.kind === 'sold');
  if (!sold.length) return null;
  const rows = sold.flatMap(f => f.rows);
  const summarize = (sales: Sale[]) => ({
    sales: sales.length,
    cards: sales.reduce((sum, r) => sum + r.quantity, 0),
    proceeds: round2(sales.reduce((sum, r) => sum + r.soldPrice, 0)),
    cost: round2(sales.reduce((sum, r) => sum + r.costBasis, 0)),
    profit: round2(sales.reduce((sum, r) => sum + (r.profit ?? round2(r.soldPrice - r.costBasis)), 0)),
  });
  const years = [...new Set(rows.flatMap(r => r.dateSold ? [r.dateSold.slice(0, 4)] : []))].sort().reverse();
  return [{ period: 'All time', ...summarize(rows) }, ...years.map(period => ({
    period, ...summarize(rows.filter(r => r.dateSold?.startsWith(period))),
  }))];
}
