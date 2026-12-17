import { round2 } from './types';
import type { ClSoldRow } from './cardLadder';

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
