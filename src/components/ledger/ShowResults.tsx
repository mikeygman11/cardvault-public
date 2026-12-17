'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import Card from '@/components/ui/Card';
import type { Books } from '@/services/cardBooks';
import { cn } from '@/lib/utils';
import { money, plClass } from './format';
import { monthName, regroup, useBooks, whole, YearPicker } from './money';

type Show = Books['shows'][number];

const COLS = 'md:grid md:grid-cols-[minmax(0,1fr)_repeat(5,5.5rem)_1.25rem] md:items-center md:gap-3';

/** What each show added to the owner's money, from the budget and then the app. */
export default function ShowResults() {
  const [year, setYear] = useState<string>();
  const [open, setOpen] = useState<string | null>(null);
  const { data: b, mutate } = useBooks(year);
  if (!b) return null;
  if (!b.source && !year) {
    return (
      <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
        Want results for every show? <Link href="/net-cost" className="font-semibold text-brand-700 hover:underline">Upload your master budget</Link> and each show&apos;s cash, Venmo and table fees are added up here.
      </p>
    );
  }
  const total = b.shows.reduce((s, x) => s + x.made, 0);
  const tables = b.shows.reduce((s, x) => s + x.table, 0);
  const linked = b.shows.filter(s => s.review.linked > 0).length;
  const odd = b.lines.filter((l) => b.backwards.includes(l.key));
  const oddNames = Array.from(new Set(odd.map((l) => l.what)));
  const settle = async (what: string, to: 'flip' | 'cards') => { await regroup(odd.filter((l) => l.what === what).map((l) => l.key), to); await mutate(); };
  const loose = Array.from(new Set(b.looseTables.map((l) => l.what))).map((what) => {
    const own = b.looseTables.filter((l) => l.what === what);
    return `${what} (${whole(own.reduce((s, l) => s + l.amount, 0))}${own.length > 1 ? ` in ${own.length} payments` : `, paid in ${monthName(own[0].month)}`})`;
  });

  return (
    <Card title="Results by show" padding="none" titleAction={<YearPicker years={b.years} year={b.year} onChange={setYear} />}>
      <div className="px-5 py-4">
        <p className="text-sm text-slate-700">
          <b className={cn('text-2xl tabular-nums', plClass(total))}>{whole(total, true)}</b> from {b.shows.length} shows, after {whole(tables)} in tables
        </p>
        <p className="mt-1 text-sm text-slate-600">Net cash after purchases and tables. Includes budget-only bulk sales.</p>
        <p className="mt-2 text-xs text-slate-600">{linked} of {b.shows.length} entries have linked sales. Open a show to compare Card Ladder.</p>
        {oddNames.map((what) => (
          <p key={what} className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm leading-relaxed text-amber-900">
            &ldquo;{what}&rdquo; ({money(odd.filter((l) => l.what === what).reduce((s, l) => s + l.amount, 0))}) is in your budget as money going out, but it reads like money coming in.{' '}
            <button className="font-semibold underline" onClick={() => settle(what, 'flip')}>Count it as money in</button>{' or '}
            <button className="font-semibold underline" onClick={() => settle(what, 'cards')}>leave it</button>.
          </p>
        ))}
      </div>
      <div className={cn(COLS, 'hidden border-y border-slate-200 bg-slate-50 px-5 py-2 text-right text-xs font-medium text-slate-600')}>
        <span className="text-left">Show</span><span>Took</span><span>Came back</span><span>Bought</span><span>Table</span><span>Made</span><span />
      </div>
      <ul className="divide-y divide-slate-200 border-t border-slate-200 md:border-t-0">
        {b.shows.map((s) => (
          <li key={s.id}>
            <button aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} className={cn('flex w-full items-start justify-between gap-3 px-5 py-3 text-left hover:bg-slate-50 md:text-right', COLS)}>
              <span className="min-w-0 text-left">
                <span className="block text-sm font-semibold text-slate-900">{s.name}</span>
                <span className={cn('block text-xs', s.review.linked ? 'text-slate-600' : 'text-amber-800')}>
                  {s.review.linked ? (s.review.hasExport ? `${s.review.matched}/${s.review.linked} sales match Sold` : 'Sales linked')
                    : s.review.possible.length ? 'Review dates' : s.lines.length ? 'Budget only' : 'No linked sales'}
                </span>
                <span className="block text-xs leading-relaxed text-slate-600">{monthName(s.month)}<span className="md:hidden">{phoneLine(s)}</span></span>
              </span>
              {[s.brought, s.cashBack + s.appBack, s.bought, s.table].map((n, i) => <span key={i} className="hidden text-sm tabular-nums text-slate-700 md:block">{n ? whole(n) : '—'}</span>)}
              <span className={cn('text-base font-bold tabular-nums', plClass(s.made))}>{whole(s.made, true)}</span>
              <ChevronDown size={16} className={cn('hidden text-slate-500 transition-transform md:block', open === s.id && 'rotate-180')} />
            </button>
            {open === s.id && <Detail s={s} />}
          </li>
        ))}
        {b.shows.length === 0 && <li className="px-5 py-6 text-center text-sm text-slate-600">No shows in {b.year}.</li>}
      </ul>
      {loose.length > 0 && (
        <p className="border-t border-slate-200 px-5 py-4 text-sm leading-relaxed text-slate-700">
          <b className="text-slate-900">Tables with no results written down:</b> {loose.join('; ')}.
        </p>
      )}
    </Card>
  );
}

const phoneLine = (s: Show) => [
  s.brought ? ` · took ${whole(s.brought)}` : '', ` · back ${whole(s.cashBack + s.appBack)}`,
  s.bought ? ` · bought ${whole(s.bought)}` : '', s.table ? ` · table ${whole(s.table)}` : '',
].join('');

function Detail({ s }: { s: Show }) {
  return (
    <div className="space-y-3 bg-slate-50 px-5 py-4 text-sm">
      {s.combined && <p className="text-xs text-slate-600">Your budget writes these shows down together, so they can&apos;t be split.</p>}
      <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-3 text-slate-700">
        <p className="font-semibold text-slate-900">{s.review.dates.join(', ') || 'Show date unconfirmed'}</p>
        {s.review.hasExport && s.review.linked > 0 && <p>Card Ladder matched {s.review.matched} of {s.review.linked} sales by name, date and price for {money(s.review.proceeds)}. Trades are separate.</p>}
        {s.review.late > 0 && <p className="text-amber-800">{s.review.late} additional matches totaling {money(s.review.lateValue)} were logged within three days after the show. Excluded pending review.</p>}
        {s.review.possible.length > 0 && <>
          <p>Possible dates from unassigned Business sales in Sold. {s.review.sharedMonth && 'Other shows share this month. '}These sales stay out of show totals until confirmed.</p>
          {s.review.possible.map(p => <p key={p.day} className="text-sm tabular-nums">{p.day} · {p.count} sales · {money(p.proceeds)} {p.byName && '· name mentioned'}</p>)}
        </>}
        <p className="text-xs text-slate-600">Gross sales and net cash measure different things. Bulk sales can appear only in your budget.</p>
      </div>
      {s.lines.length > 0 ? (
        <ul className="space-y-1.5">
          {s.lines.map((l) => (
            <li key={l.key} className="flex justify-between gap-3">
              <span className="min-w-0 text-slate-700">{l.what}{l.notes && <span className="text-slate-500"> · {l.notes}</span>}</span>
              <span className={cn('shrink-0 tabular-nums', l.way === 'in' ? 'text-emerald-700' : 'text-slate-800')}>{l.way === 'in' ? '+' : '-'}{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-slate-700">From the cards, expenses and cash count you logged in the app.</p>}
      {s.cards && (s.cards.sold > 0 || s.cards.traded > 0) && (
        <p className="border-t border-slate-200 pt-3 text-slate-700">
          Cards the app knows by name: sold {s.cards.sold} for {money(s.cards.proceeds)}{s.cards.traded ? `, traded ${s.cards.traded}` : ''}. Profit on those: <b className={plClass(s.cards.profit)}>{money(s.cards.profit, { sign: true })}</b>.
        </p>
      )}
    </div>
  );
}
