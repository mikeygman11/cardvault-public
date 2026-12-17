'use client';

import { useState } from 'react';
import type { collectionStats, soldStats } from '@/lib/ledger/soldStats';
import Link from 'next/link';
import useSWR from 'swr';
import { fetcher } from '@/lib/fetcher';
import { cn } from '@/lib/utils';
import { money, plClass } from './format';
import { AddMoney, monthName, whole } from './money';

interface Side { n: number; cost: number; value: number }
interface Overview {
  exported: ReturnType<typeof collectionStats>;
  sold: ReturnType<typeof soldStats>;
  business: Side; pc: Side; ladder: number; noValue: number;
  total: { spent: number; sold: number; net: number; asOf: string } | null;
  year: { year: string; spent: number; sold: number; lastMonth: string | null; notInBudget: number };
  shows: { id: string; name: string; month: string; made: number; table: number }[];
  showsMade: number; showCount: number;
}

/** The daily overview: what the cards are worth, what's in them, this year, and the latest shows. */
export default function Portfolio() {
  const { data: o, error, mutate } = useSWR<Overview>('/api/ledger/overview', fetcher);
  const [period, setPeriod] = useState('All time');
  const sold = o?.sold?.find(x => x.period === period) ?? o?.sold?.[0];
  if (error) return <p className="text-sm text-red-700">{error.message}</p>;
  if (!o) return <div className="h-72 animate-pulse rounded-2xl border border-slate-200 bg-white" />;
  const ahead = o.total ? o.ladder - o.total.net : null;
  const took = o.year.sold - o.year.spent;
  return (
    <>
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Card Ladder Sold</h2>
        {sold && <select aria-label="Sales period" className="rounded-lg border border-slate-300 p-2" value={sold.period} onChange={e => setPeriod(e.target.value)}>
          {o.sold?.map(x => <option key={x.period}>{x.period}</option>)}
        </select>}
      </div>
      {sold && <>
        <div className="my-3 grid gap-3 sm:grid-cols-3">
          {[['Sold for', sold.proceeds], ['Cost', sold.cost], ['Profit', sold.profit]].map(([label, amount]) =>
            <div key={label}><p className="text-sm text-slate-600">{label}</p>
              <strong className={cn('text-2xl tabular-nums', label === 'Profit' && plClass(amount))}>{money(amount)}</strong></div>)}
        </div>
        <p className="text-sm">{sold.sales.toLocaleString()} sales across {sold.cards.toLocaleString()} cards</p>
        <p className="my-2 text-xs text-slate-600">Latest applied Sold file for each portfolio. Includes trades recorded as sales. Budget-only entries are separate.</p>
      </>}
      <Link className="text-sm font-semibold text-brand-700" href="/reconcile">{sold ? 'Update' : 'Upload'} Card Ladder files</Link>
    </section>
    <section aria-label="Portfolio" className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-4 p-5">
        <div>
          {o.exported && <>
            <p className="text-sm text-slate-600">Card Ladder Collection export</p>
            <p className="text-3xl font-bold tabular-nums text-slate-900">{money(o.exported.value)}</p>
            <p className="mb-3 text-sm text-slate-600">{o.exported.count} rows, {o.exported.unpriced} unpriced</p>
          </>}
          <p className="text-sm text-slate-600">CardVault holdings</p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{money(o.ladder)}</p>
          <p className="mt-1 text-sm text-slate-600">Business {whole(o.business.value)} ({o.business.n} cards) · PC {whole(o.pc.value)} ({o.pc.n})</p>
          {o.noValue > 0 && <p className="mt-1 text-xs text-slate-600">{o.noValue} card{o.noValue === 1 ? ' has' : 's have'} no Card Ladder value and count as $0.</p>}
        </div>
        <AddMoney onDone={() => mutate()} />
      </div>

      <div className="grid grid-cols-1 border-t border-slate-200 sm:grid-cols-3">
        {o.total
          ? <Stat label="Still in cards" value={whole(o.total.net)} sub={`Purchases sheet spent ${whole(o.total.spent)}, sold ${whole(o.total.sold)}`} href="/net-cost" />
          : <Stat label="Still in cards" value="—" sub="upload your card purchases sheet" href="/net-cost" />}
        <Stat label={ahead !== null && ahead < 0 ? 'Behind by' : 'Ahead by'} value={ahead === null ? '—' : whole(Math.abs(ahead))} cls={ahead === null ? undefined : plClass(ahead)} sub="at CardVault holdings value, before fees" />
        <Stat label={took >= 0 ? `Took out of cards in ${o.year.year}` : `Put into cards in ${o.year.year}`} value={whole(Math.abs(took))} sub="Budget and app entries, all year" href="/itemized" />
      </div>

      {o.shows.length > 0 && (
        <div className="border-t border-slate-200 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900">Latest shows</p>
            <Link href="/shows" className="text-sm text-brand-700 hover:underline"><b>{whole(o.showsMade, true)}</b> from {o.showCount} shows this year</Link>
          </div>
          <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">
            {o.shows.map((s) => (
              <li key={s.id} className="flex justify-between gap-3 py-1 text-sm">
                <span className="min-w-0 truncate text-slate-700">{s.name} <span className="text-slate-500">{monthName(s.month)}</span></span>
                <span className={cn('font-semibold tabular-nums', plClass(s.made))}>{whole(s.made, true)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
    </>
  );
}

function Stat({ label, value, sub, cls, href }: { label: string; value: string; sub: string; cls?: string; href?: string }) {
  const body = (
    <>
      <p className="text-xs text-slate-600">{label}</p>
      <p className={cn('text-xl font-bold tabular-nums sm:text-2xl', cls ?? 'text-slate-900')}>{value}</p>
      <p className="text-xs leading-snug text-slate-600">{sub}</p>
    </>
  );
  return <div className="min-w-0 border-slate-200 px-5 py-4 border-b last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">{href ? <Link href={href} className="block hover:opacity-80">{body}</Link> : body}</div>;
}
