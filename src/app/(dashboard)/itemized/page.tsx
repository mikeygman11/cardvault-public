'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ChevronDown, Download, Trash2 } from 'lucide-react';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { money } from '@/components/ledger/format';
import { AddMoney, APP_GROSS, CopyForBudget, monthName, regroup, useBooks, whole, yearParts, YearPicker } from '@/components/ledger/money';
import { api } from '@/lib/fetcher';
import { GROUPS, type BookLine, type Group } from '@/lib/ledger/cardBooks';
import { cn } from '@/lib/utils';

const NOTE: Partial<Record<Group, string>> = {
  check: 'These were filed under Hobbies or Amazon and could be either. Pick a group for each, or Not for cards.',
  float: 'Not a cost. The cash came home or turned into cards at the show.',
  skip: 'Left out of every total and the download.',
};
const PAGE = 60;

export default function ItemizedPage() {
  const [year, setYear] = useState<string>();
  const { data: b, error, mutate } = useBooks(year);
  const [open, setOpen] = useState<Group | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const hits = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n.length < 2 || !b ? null : b.lines.filter((l) => `${l.what} ${l.notes} ${l.card?.cardName ?? ''} ${l.account}`.toLowerCase().includes(n));
  }, [b, q]);

  if (error) return <p className="text-red-700">{error.message}</p>;
  if (!b) return <LoadingSpinner fullPage />;

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Not saved');
    }
  };
  const move = (l: BookLine, to: Group) => run(() => regroup([l.key], to));
  const remove = (l: BookLine) => run(() => api('/api/ledger/books', 'POST', { remove: l.key }));
  const order = (g: Group) => (g === 'check' ? -1 : 0);
  const groups = [...b.totals].sort((x, y) => order(x.group) - order(y.group));
  const net = b.spent - b.sold;

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start gap-2">
        <YearPicker years={b.years} year={b.year} onChange={setYear} />
        <a href={`/api/ledger/books?year=${b.year}&file=1`} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"><Download size={16} /> Download for taxes</a>
        <AddMoney onDone={() => mutate()} />
        <CopyForBudget key={`${b.year}${b.notInBudget}`} year={b.year} count={b.source ? b.notInBudget : 0} />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <p className="text-sm text-slate-600">{net > 0 ? 'Put into' : 'Took out of'} cards in {b.year}</p>
        <p className="text-4xl font-bold tabular-nums text-slate-900">{whole(Math.abs(net))}</p>
        <ul className="mt-3 space-y-3 border-t border-slate-200 pt-3 text-sm">
          {yearParts(b).map((p) => (
            <li key={p.label}>
              <p className="text-slate-900"><b>{p.label}:</b> spent {whole(p.spent)}, sold {whole(p.sold)}.</p>
              {p.app && <p className="text-xs text-slate-600">{APP_GROSS}</p>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          {b.source
            ? <>{b.source.fileName} through {monthName(b.source.lastMonth)}{b.notInBudget > 0 && <>, then {b.notInBudget} lines from the app</>}. <Link href="/net-cost" className="font-semibold text-brand-700 hover:underline">Upload a newer budget</Link> when you have one.</>
            : <>From the app only. <Link href="/net-cost" className="font-semibold text-brand-700 hover:underline">Upload your {b.year} budget</Link> to add low-end singles, tables and supplies.</>}
        </p>
      </div>

      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every line" aria-label="Search every line" className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400" />
      {err && <p className="text-sm text-red-700">{err}</p>}

      {hits ? (
        <Card title={`${hits.length} line${hits.length === 1 ? '' : 's'}, ${money(hits.reduce((s, l) => s + (l.way === 'out' ? l.amount : 0), 0))} out and ${money(hits.reduce((s, l) => s + (l.way === 'in' ? l.amount : 0), 0))} in`} padding="none">
          <Lines key={q} lines={hits} onMove={move} onRemove={remove} />
        </Card>
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-slate-200">
            {groups.map((g) => (
              <li key={g.group}>
                <button aria-expanded={open === g.group} onClick={() => setOpen(open === g.group ? null : g.group)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className={cn('block text-sm font-semibold', g.group === 'check' ? 'text-amber-800' : 'text-slate-900')}>{g.label}</span>
                    <span className="block text-xs text-slate-600">{g.n} line{g.n === 1 ? '' : 's'}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="text-right">
                      <span className="block text-sm font-semibold tabular-nums text-slate-900">{money(Math.abs(g.net))}</span>
                      <span className="block text-xs text-slate-600">{g.net >= 0 ? 'out' : 'in'}</span>
                    </span>
                    <ChevronDown size={16} className={cn('text-slate-500 transition-transform', open === g.group && 'rotate-180')} />
                  </span>
                </button>
                {open === g.group && (
                  <div className="border-t border-slate-200 bg-slate-50">
                    {NOTE[g.group] && <p className="px-5 pt-3 text-sm text-slate-700">{NOTE[g.group]}</p>}
                    <Lines lines={b.lines.filter((l) => l.group === g.group)} onMove={move} onRemove={remove} />
                  </div>
                )}
              </li>
            ))}
            {groups.length === 0 && <li className="px-5 py-8 text-center text-sm text-slate-600">Nothing for {b.year} yet.</li>}
          </ul>
        </Card>
      )}

      <p className="text-xs leading-relaxed text-slate-600">
        This is a record of what you paid, not a tax return. Ask your accountant how to treat cards you still hold, personal-collection cards, trades, and driving or hotels for shows, which aren&apos;t in here unless you add them.
      </p>
    </div>
  );
}

function Lines({ lines, onMove, onRemove }: { lines: BookLine[]; onMove: (l: BookLine, to: Group) => void; onRemove: (l: BookLine) => void }) {
  const [n, setN] = useState(PAGE);
  return (
    <>
      <ul className="divide-y divide-slate-200">
        {lines.slice(0, n).map((l) => (
          <li key={l.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5 text-sm">
            <div className="min-w-0 flex-1 basis-56">
              <p className="break-words text-slate-900">
                {l.card ? <Link href={`/inventory/${l.card.cardId}`} className="hover:text-brand-700">{l.card.cardName}</Link> : l.what}
              </p>
              <p className="text-xs text-slate-600">{[l.date ?? monthName(l.month), l.card && l.what !== l.card.cardName ? l.what : '', l.notes, l.account, l.from ? 'app' : `budget, ${l.filedUnder}`].filter(Boolean).join(' · ')}</p>
            </div>
            <span className={cn('tabular-nums', l.way === 'in' ? 'text-emerald-700' : 'text-slate-900')}>{l.way === 'in' ? '+' : ''}{money(l.amount)}</span>
            <select aria-label={`Group for ${l.what}`} value={l.group} onChange={(e) => onMove(l, e.target.value as Group)} className="w-40 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700">
              {(Object.keys(GROUPS) as Group[]).map((g) => <option key={g} value={g}>{GROUPS[g]}</option>)}
            </select>
            {l.from === 'added' && <button aria-label={`Remove ${l.what}`} onClick={() => onRemove(l)} className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800"><Trash2 size={14} /></button>}
          </li>
        ))}
      </ul>
      {lines.length > n && <button onClick={() => setN(n + 200)} className="w-full px-5 py-3 text-sm font-semibold text-brand-700 hover:underline">Show more ({lines.length - n} left)</button>}
    </>
  );
}
