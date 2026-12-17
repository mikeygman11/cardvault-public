'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Check, ClipboardCopy, Plus } from 'lucide-react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { api, fetcher } from '@/lib/fetcher';
import type { Edit, Group } from '@/lib/ledger/cardBooks';
import type { Books } from '@/services/cardBooks';
import { todayLocal, toNumberOrNull } from './format';

export const monthName = (m: string, year = false) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', ...(year && { year: 'numeric' }) });
export const whole = (n: number, sign = false) => `${Math.round(n) < 0 ? '-' : sign && Math.round(n) > 0 ? '+' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

export const useBooks = (year?: string) => useSWR<Books>(`/api/ledger/books${year ? `?year=${year}` : ''}`, fetcher, { keepPreviousData: true });
export const regroup = (keys: string[], group: Edit | 'reset') => api('/api/ledger/books', 'POST', { keys, group });

// ── money with no card ──

const KINDS: { label: string; way: 'in' | 'out'; group: Group }[] = [
  { label: 'Sold cards that aren\'t in the app', way: 'in', group: 'sales' },
  { label: 'Bought cards that aren\'t in the app', way: 'out', group: 'cards' },
  { label: 'Show table', way: 'out', group: 'tables' },
  { label: 'Supplies and displays', way: 'out', group: 'supplies' },
  { label: 'Grading', way: 'out', group: 'grading' },
  { label: 'Shipping', way: 'out', group: 'shipping' },
  { label: 'Travel', way: 'out', group: 'travel' },
  { label: 'Fees', way: 'out', group: 'fees' },
  { label: 'Insurance', way: 'out', group: 'insurance' },
  { label: 'Membership', way: 'out', group: 'memberships' },
  { label: 'Refund I got', way: 'in', group: 'refunds' },
];

export function AddMoney({ onDone }: { onDone: () => unknown }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(0);
  const [v, setV] = useState({ amount: '', what: '', date: todayLocal(), account: 'Cash' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cls = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400';

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const amount = toNumberOrNull(v.amount);
      if (!amount || amount < 0) throw new Error('Enter an amount');
      const k = KINDS[kind];
      await api('/api/ledger/books', 'POST', { add: { amount, what: v.what.trim() || k.label, notes: '', date: v.date, account: v.account, way: k.way, group: k.group } });
      await onDone();
      setOpen(false);
      setV({ ...v, amount: '', what: '' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not saved');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><Plus size={16} /> Add money</Button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add money in or out">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <p className="text-sm text-slate-600">For low-end singles, bulk, tables and supplies. Cards you log with Buy or Sell are already counted.</p>
          <label className="block text-sm text-slate-700">What kind
            <select className={cls} value={kind} onChange={(e) => setKind(Number(e.target.value))}>{KINDS.map((k, i) => <option key={k.label} value={i}>{k.label}</option>)}</select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block min-w-0 text-sm text-slate-700">Amount<input autoFocus inputMode="decimal" className={cls} value={v.amount} placeholder="0.00" onChange={(e) => setV({ ...v, amount: e.target.value.replace(/[^\d.]/g, '') })} /></label>
            <label className="block min-w-0 text-sm text-slate-700">Date<input type="date" required className={cls} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
          </div>
          <label className="block text-sm text-slate-700">Description<input className={cls} maxLength={200} value={v.what} placeholder="Elks December Venmo" onChange={(e) => setV({ ...v, what: e.target.value })} /><span className="mt-1 block text-xs text-slate-500">Name the show and it counts toward that show&apos;s result.</span></label>
          <label className="block text-sm text-slate-700">Paid with<input className={cls} maxLength={60} value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })} /></label>
          {err && <p className="text-sm text-red-700">{err}</p>}
          <Button type="submit" loading={busy} className="w-full">Save</Button>
        </form>
      </Modal>
    </>
  );
}

/** Puts what the budget is missing on the clipboard, in its own columns. */
export function CopyForBudget({ year, count }: { year: string; count: number }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'blocked'>('idle');
  if (!count) return null;
  async function copy() {
    setState('busy');
    try {
      const r = (await fetcher(`/api/ledger/books?year=${year}&budget=1`)) as { rows: (string | number)[][] };
      await navigator.clipboard.writeText(r.rows.map((x) => x.map((c) => String(c).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n'));
      setState('done');
    } catch {
      setState('blocked');
    }
  }
  return (
    <div>
      <Button variant="secondary" loading={state === 'busy'} onClick={copy}>
        {state === 'done' ? <Check size={16} /> : <ClipboardCopy size={16} />} {state === 'done' ? `Copied ${count} rows` : `Copy ${count} rows for my budget`}
      </Button>
      {state === 'done' && <p className="mt-1 text-xs text-slate-600">Paste under the last row of your Transactions sheet.</p>}
      {state === 'blocked' && <p className="mt-1 text-xs text-red-700">Copying didn&apos;t work. Use Download instead.</p>}
    </div>
  );
}

/** Budget months and app months add up differently, so they're never shown as one gross number. */
export function yearParts(b: Books) {
  const through = b.source?.lastMonth ?? '';
  const part = (label: string, months: Books['months'], app: boolean) => ({ label, app, spent: months.reduce((s, m) => s + m.spent, 0), sold: months.reduce((s, m) => s + m.sold, 0), n: months.length });
  const [budget, app] = [b.months.filter((m) => m.month <= through), b.months.filter((m) => m.month > through)];
  const span = (m: Books['months']) => (m.length ? (m.length === 1 ? monthName(m[0].month) : `${monthName(m[0].month)} to ${monthName(m[m.length - 1].month)}`) : '');
  return [part(span(budget), budget, false), part(span(app), app, true)].filter((p) => p.n > 0);
}
export const APP_GROSS = 'From Card Ladder, where a trade counts as a sale and a buy, so both sides run high. The difference is right.';

export function YearPicker({ years, year, onChange }: { years: string[]; year: string; onChange: (y: string) => void }) {
  return (
    <select aria-label="Year" value={year} onChange={(e) => onChange(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
      {years.map((y) => <option key={y}>{y}</option>)}
    </select>
  );
}
