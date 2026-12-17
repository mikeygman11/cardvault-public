import type { Collection, Money } from './types';

export const num = (v: Money | null | undefined): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

export function money(v: Money | null | undefined, opts: { blank?: string; sign?: boolean } = {}): string {
  const n = num(v);
  if (n === null) return opts.blank ?? '—';
  const s = Math.abs(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  if (n < 0) return `-${s}`;
  return opts.sign && n > 0 ? `+${s}` : s;
}

export const plClass = (v: Money | null | undefined) => {
  const n = num(v) ?? 0;
  return n > 0 ? 'text-emerald-700' : n < 0 ? 'text-red-700' : 'text-slate-600';
};

/** ISO timestamp or @db.Date → YYYY-MM-DD (dates are stored as UTC midnight). */
export const ymd = (v: string | null | undefined) => (v ? v.slice(0, 10) : '');

export const todayLocal = () => new Date().toLocaleDateString('en-CA');

export const collectionLabel = (c: Collection) => (c === 'PC' ? 'PC' : 'Business');

/** Turn an <input> value into the API's money/number field (blank → null). */
export const toNumberOrNull = (s: string): number | null => {
  const t = s.replace(/[$,\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`"${s}" is not a number`);
  return n;
};
