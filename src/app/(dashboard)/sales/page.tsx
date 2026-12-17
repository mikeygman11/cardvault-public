'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Download, ListChecks, Search } from 'lucide-react';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import PaidWith from '@/components/ledger/PaidWith';
import EditableCell from '@/components/ledger/EditableCell';
import { collectionLabel, money, num, plClass, toNumberOrNull, ymd } from '@/components/ledger/format';
import type { ApiDisposal, ApiShow } from '@/components/ledger/types';
import { api, fetcher } from '@/lib/fetcher';
import { paidHow, type PaidHow } from '@/lib/ledger/rules';
import { cn } from '@/lib/utils';

const PAGE = 100;

export default function SalesPage() {
  const thisYear = String(new Date().getFullYear());
  const [year, setYear] = useState(thisYear);
  const [how, setHow] = useState<PaidHow | ''>('');
  const [collection, setCollection] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);

  const qs = new URLSearchParams({ ...(year && { year }), ...(collection && { collection }) }).toString();
  const { data, isLoading, mutate } = useSWR<ApiDisposal[]>(`/api/ledger/disposals?${qs}`, fetcher);
  const { data: shows } = useSWR<(ApiShow & { pl: unknown })[]>('/api/ledger/shows', fetcher);

  const matching = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((d) => !n || (d.card?.cardName ?? '').toLowerCase().includes(n) || (d.card?.subject ?? '').toLowerCase().includes(n) || (d.venue ?? '').toLowerCase().includes(n));
  }, [data, q]);
  const howOf = (d: ApiDisposal) => paidHow({ type: d.type, cashReceived: num(d.cashReceived) });
  const count = useMemo(() => {
    const c: Record<PaidHow, number> = { CASH: 0, TRADE: 0, BOTH: 0 };
    for (const d of matching) c[howOf(d)]++;
    return c;
  }, [matching]);
  const rows = useMemo(() => (how ? matching.filter((d) => howOf(d) === how) : matching), [matching, how]);

  const totals = useMemo(() => {
    const t = { n: rows.length, proceeds: 0, pl: 0, cash: 0 };
    for (const d of rows) {
      t.proceeds += num(d.proceeds) ?? 0;
      t.pl += num(d.realizedPl) ?? 0;
      t.cash += d.type === 'SALE' ? num(d.proceeds) ?? 0 : num(d.cashReceived) ?? 0;
    }
    return t;
  }, [rows]);

  const patch = async (id: number, body: Record<string, unknown>) => {
    await api(`/api/ledger/disposals/${id}`, 'PATCH', body);
    await mutate();
  };

  const shown = rows.slice(page * PAGE, (page + 1) * PAGE);
  const pages = Math.ceil(rows.length / PAGE);
  const years = Array.from({ length: 4 }, (_, i) => String(Number(thisYear) - i));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={year} onChange={(v) => { setYear(v); setPage(0); }} options={[['', 'All years'], ...years.map((y) => [y, y] as [string, string])]} />
        <Select value={collection} onChange={(v) => { setCollection(v); setPage(0); }} options={[['', 'All collections'], ['BUSINESS', 'Business'], ['PC', 'PC']]} />
        <div className="relative flex-1 min-w-[12rem]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Search card, player, venue" className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder-slate-400" />
        </div>
        <Link href="/sales/backfill" className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          <ListChecks size={14} /> Cash or trade, in bulk
        </Link>
        <a href={`/api/ledger/export?kind=sales${year ? `&year=${year}` : ''}`} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-200">
          <Download size={14} /> CSV
        </a>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="How you were paid">
        {([['', 'All', matching.length], ['CASH', 'Cash', count.CASH], ['TRADE', 'Trade', count.TRADE], ['BOTH', 'Cash + trade', count.BOTH]] as const).map(([v, label, n]) => (
          <button key={v} aria-pressed={how === v} onClick={() => { setHow(v); setPage(0); }}
            className={cn('shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium', how === v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:text-slate-800')}>
            {label} <span className="tabular-nums text-slate-600">{n.toLocaleString()}</span>
          </button>
        ))}
      </div>

      <p className="text-sm text-slate-600">
        {totals.n.toLocaleString()} cards · went for {money(totals.proceeds)}, {money(totals.cash)} of it cash · profit{' '}
        <span className={plClass(totals.pl)}>{money(totals.pl, { sign: true })}</span>
      </p>

      {isLoading ? <LoadingSpinner /> : (
        <>
        <ul className="space-y-2 md:hidden">
          {shown.map((d) => (
            <li key={d.id} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/inventory/${d.cardId}`} className="line-clamp-2 text-sm text-slate-900">#{d.cardId} {d.card?.cardName}</Link>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-sm font-semibold text-slate-900">{money(d.proceeds)}</p>
                  <p className={cn('text-xs', plClass(d.realizedPl))}>{money(d.realizedPl, { sign: true })}</p>
                </div>
              </div>
              <p className="mb-2 mt-0.5 text-xs text-slate-500">{[ymd(d.date), d.show?.name ?? d.venue].filter(Boolean).join(' · ')}</p>
              <PaidWith sale={d} onSave={(body) => patch(d.id, body)} />
            </li>
          ))}
          {shown.length === 0 && <li className="py-10 text-center text-sm text-slate-500">No sales match.</li>}
        </ul>
        <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
          <table className="w-full text-sm">
            <thead className="bg-white text-left text-xs uppercase tracking-wide text-slate-600">
              <tr>
                <th className="px-2 py-2">Date</th>
                <th className="px-2 py-2">Card</th>
                <th className="px-2 py-2">How you were paid</th>
                <th className="px-2 py-2 text-right">Went for</th>
                <th className="px-2 py-2 text-right">Cost</th>
                <th className="px-2 py-2 text-right">P&L</th>
                <th className="px-2 py-2">Venue</th>
                <th className="px-2 py-2">Show</th>
                <th className="px-2 py-2">Paid via</th>
                <th className="px-2 py-2 text-right">Tax</th>
                <th className="px-2 py-2">Remitter</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {shown.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 align-top">
                  <td className="min-w-[7.5rem] whitespace-nowrap px-2 py-2 tabular-nums text-slate-600">
                    <EditableCell value={ymd(d.date)} type="date" onSave={(s) => patch(d.id, { date: s })} />
                  </td>
                  <td className="min-w-[18rem] max-w-sm px-2 py-2">
                    <Link href={`/inventory/${d.cardId}`} className="text-slate-900 hover:text-brand-700">#{d.cardId} {d.card?.cardName}</Link>
                    {d.card && <span className={cn('ml-1.5 rounded px-1 text-[10px]', d.card.collection === 'PC' ? 'bg-violet-500/15 text-violet-700' : 'bg-sky-500/15 text-sky-700')}>{collectionLabel(d.card.collection)}</span>}
                  </td>
                  <td className="px-2 py-2">
                    <PaidWith sale={d} onSave={(body) => patch(d.id, body)} />
                  </td>
                  <td className="px-2 py-2 w-24 text-right tabular-nums">
                    <EditableCell value={String(num(d.proceeds))} display={money(d.proceeds)} type="number" className="text-right" onSave={(s) => patch(d.id, { proceeds: toNumberOrNull(s) ?? 0 })} />
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-600">{money(d.costBasis)}</td>
                  <td className={cn('px-2 py-2 text-right tabular-nums', plClass(d.realizedPl))}>{money(d.realizedPl, { sign: true })}</td>
                  <td className="px-2 py-2 w-32"><EditableCell value={d.venue ?? ''} placeholder="—" onSave={(s) => patch(d.id, { venue: s || null })} /></td>
                  <td className="px-2 py-2">
                    <select
                      value={d.showId ?? ''}
                      onChange={(e) => patch(d.id, { showId: e.target.value ? Number(e.target.value) : null })}
                      className="max-w-[9rem] rounded border border-transparent bg-transparent text-xs text-slate-700 hover:border-slate-300"
                    >
                      <option value="">—</option>
                      {(shows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-2 w-24"><EditableCell value={d.paymentMethod ?? ''} placeholder="—" onSave={(s) => patch(d.id, { paymentMethod: s || null })} /></td>
                  <td className="px-2 py-2 w-20 text-right tabular-nums">
                    <EditableCell value={num(d.salesTax) === null ? '' : String(num(d.salesTax))} display={money(d.salesTax, { blank: '—' })} type="number" className="text-right" onSave={(s) => patch(d.id, { salesTax: toNumberOrNull(s) })} />
                  </td>
                  <td className="px-2 py-2">
                    <select
                      value={d.taxRemittedBy ?? ''}
                      onChange={(e) => patch(d.id, { taxRemittedBy: e.target.value || null })}
                      className="rounded border border-transparent bg-transparent text-xs text-slate-700 hover:border-slate-300"
                    >
                      <option value="">—</option>
                      <option value="PLATFORM">Platform</option>
                      <option value="ME">Me</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="disabled:opacity-40">Previous</button>
          <span>Page {page + 1} of {pages}</span>
          <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="disabled:opacity-40">Next</button>
        </div>
      )}
    </div>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}
