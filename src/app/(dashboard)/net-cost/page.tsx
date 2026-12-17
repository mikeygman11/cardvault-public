'use client';

import Link from 'next/link';
import { Fragment, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { AlertTriangle, ChevronDown, Upload } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { money, plClass } from '@/components/ledger/format';
import { AddMoney, APP_GROSS, monthName, useBooks, whole } from '@/components/ledger/money';
import { fetcher, upload } from '@/lib/fetcher';
import type { Lot, LotsData } from '@/lib/ledger/ownerSheets';
import type { Books } from '@/services/cardBooks';
import type { NetCost } from '@/services/ownerSheets';
import { cn } from '@/lib/utils';


export default function NetCostPage() {
  const { data, error, mutate } = useSWR<NetCost>('/api/ledger/sheets', fetcher);
  const books = useBooks();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(files: FileList) {
    setBusy(true);
    setMsg(null);
    try {
      const form = new FormData();
      Array.from(files).forEach((f) => form.append('files', f));
      const r = await upload<{ imported: { kind: string; fileName: string }[] }>('/api/ledger/sheets', form);
      setMsg({ ok: true, text: `Updated from ${r.imported.map((i) => i.fileName).join(' and ')}.` });
      await Promise.all([mutate(), books.mutate()]);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Upload failed' });
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-red-700">{error.message}</p>;
  if (!data) return <LoadingSpinner fullPage />;
  const b = data.budget?.data;
  const t = data.total;
  const y = books.data;
  const worth = data.cardsWorth;

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{[data.budget, y?.source, data.lots].filter((x) => !!x).map((x) => x!.fileName).join(', ') || 'Upload your card purchases, master budget and Lots spreadsheets. Only the card lines are kept.'}</p>
        <div className="flex flex-wrap gap-2">
        <AddMoney onDone={() => Promise.all([mutate(), books.mutate()])} />
        <Button loading={busy} variant={b ? 'secondary' : 'primary'} onClick={() => input.current?.click()}><Upload size={16} /> {b ? 'Upload newer sheets' : 'Upload sheets'}</Button>
        </div>
        <input ref={input} type="file" accept=".xlsx,.xls" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) void send(e.target.files); e.target.value = ''; }} />
      </div>
      {msg && <p className={cn('rounded-lg px-3 py-2 text-sm', msg.ok ? 'bg-emerald-500/10 text-emerald-700' : 'bg-red-500/10 text-red-700')}>{msg.text}</p>}

      {t && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-600">All time, everything you spent less everything you sold</p>
          <dl className="mt-2 grid grid-cols-3 gap-3">
            {([['Spent', t.spent], ['Sold', t.sold], ['Still in cards', t.net]] as const).map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-sm text-slate-600">{k}</dt><dd className="text-xl font-bold tabular-nums text-slate-900 sm:text-3xl">{whole(v)}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-sm leading-relaxed text-slate-700">
            Cards you hold are worth {whole(data.cardsWorth)} on Card Ladder. Sell them all for that and you&apos;re <span className={cn('font-semibold', plClass(worth - t.net))}>{whole(Math.abs(worth - t.net))} {worth >= t.net ? 'ahead' : 'behind'}</span>, before fees.
          </p>
          <p className="mt-1 text-xs text-slate-600">Your sheet through {t.asOf}{t.since.spent || t.since.sold ? `, plus ${whole(t.since.spent)} spent and ${whole(t.since.sold)} sold in the app since` : ', then whatever you log in the app'}.</p>
        </div>
      )}

      {y && y.months.length > 0 && <Months b={y} />}

      {b && (
        <>
          <details className="rounded-2xl border border-slate-200 bg-white">
            <summary className="cursor-pointer px-5 py-4 text-base font-semibold text-slate-900">Why the app and your sheet differ</summary>
            <p className="px-5 pb-4 text-sm text-slate-700">They won&apos;t match, and don&apos;t need to: low-end singles and some buys never go into Card Ladder. Your sheet is used for the totals above.</p>
            <ul className="divide-y divide-slate-200 border-t border-slate-200 text-sm">
              {data.rows.map((r, i) => (
                <li key={r.label} className="grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-[1fr_auto]">
                  <div>
                    <p className={cn('text-slate-900', i === data.rows.length - 1 && 'font-semibold')}>{r.label}</p>
                    <p className="mt-0.5 max-w-md text-xs text-slate-600">{r.meaning}</p>
                  </div>
                  <dl className={cn('grid grid-cols-3 gap-3 tabular-nums sm:w-[22rem] sm:text-right', i === data.rows.length - 1 && 'font-semibold')}>
                    {([['Budget', money(r.budget)], ['App', money(r.app)], ['Difference', money(r.gap, { sign: true })]] as const).map(([k, v]) => (
                      <div key={k}><dt className="text-xs font-normal text-slate-500">{k}</dt><dd className="text-slate-800">{v}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            {data.trades.loggedAsBuys > 100 && (
              <p className="border-t border-slate-200 px-5 py-4 text-sm leading-relaxed text-slate-700">
                <b className="text-slate-900">Trades are most of the gap.</b> You have {data.trades.count} trades worth {money(data.trades.value)}, but only {money(data.trades.markedIn)} of what you got back is marked as a trade-in. The other {money(data.trades.loggedAsBuys)} counts as cash you never spent.{' '}
                <Link href="/trades?filter=unlinked" className="font-semibold text-brand-700 hover:underline">Link what you got in each trade</Link> and the app&apos;s number moves toward your budget&apos;s.
              </p>
            )}
          </details>

          <Card title="What's in your net cost">
            <ul className="divide-y divide-slate-200 text-sm">
              {b.lines.map((l) => <li key={l.cell} className="flex justify-between gap-3 py-2"><span className="text-slate-700">{l.label}</span><span className="tabular-nums text-slate-900">{money(l.amount)}</span></li>)}
              {b.countedTwice !== 0 && <li className="flex justify-between gap-3 py-2"><span className="text-slate-700">Less: counted twice in the sheet</span><span className="tabular-nums text-slate-900">{money(-b.countedTwice)}</span></li>}
              <li className="flex justify-between gap-3 py-2 font-semibold"><span className="text-slate-900">Net</span><span className="tabular-nums text-slate-900">{money(b.correctedNet)}</span></li>
            </ul>
            <Warnings items={b.warnings} />
          </Card>
        </>
      )}

      {data.lots && <Lots d={data.lots.data} />}
    </div>
  );
}

/** This year, month by month. */
function Months({ b }: { b: Books }) {
  const firstApp = b.months.find((m) => m.month > (b.source?.lastMonth ?? ''))?.month;
  const net = b.spent - b.sold;
  return (
    <Card title={`${b.year} so far`} padding="none" titleAction={<Link href="/itemized" className="text-sm font-semibold text-brand-700 hover:underline">See every line</Link>}>
      <p className="px-5 py-4 text-sm text-slate-700">You {net > 0 ? 'put' : 'took'} <b className="text-slate-900">{whole(Math.abs(net))}</b> {net > 0 ? 'into' : 'out of'} cards this year.</p>
      <table className="w-full text-sm tabular-nums">
        <thead className="border-y border-slate-200 bg-slate-50 text-xs text-slate-600"><tr><th className="px-5 py-2 text-left font-medium">Month</th><th className="px-2 py-2 text-right font-medium">Spent</th><th className="px-2 py-2 text-right font-medium">Sold</th><th className="px-5 py-2 text-right font-medium">Cash in or out</th></tr></thead>
        <tbody className="divide-y divide-slate-200">
          {b.months.map((m) => <Fragment key={m.month}>{m.month === firstApp && <tr><td colSpan={4} className="bg-slate-50 px-5 py-2 text-xs text-slate-600">{APP_GROSS}</td></tr>}<tr><td className="px-5 py-2 text-slate-900">{monthName(m.month)}</td><td className="px-2 py-2 text-right text-slate-700">{whole(m.spent)}</td><td className="px-2 py-2 text-right text-slate-700">{whole(m.sold)}</td><td className={cn('px-5 py-2 text-right font-semibold', plClass(m.sold - m.spent))}>{whole(m.sold - m.spent, true)}</td></tr></Fragment>)}
        </tbody>
      </table>
    </Card>
  );
}

function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-sm text-slate-800">
      <p className="flex items-center gap-1.5 font-semibold text-amber-700"><AlertTriangle size={14} /> Worth fixing in the sheet</p>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">{items.map((w) => <li key={w}>{w}</li>)}</ul>
    </div>
  );
}

const STATUS = { sold: 'sold', traded: 'traded', open: 'not sold' } as const;

function Lots({ d }: { d: LotsData }) {
  const [show, setShow] = useState<'all' | 'open' | 'lost'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return d.lots.filter((l) => (show === 'all' || (show === 'open' ? l.items.some((i) => i.status === 'open') || l.result === null : (l.result ?? 0) < 0)) && (!n || l.name.toLowerCase().includes(n) || l.items.some((i) => i.name.toLowerCase().includes(n))));
  }, [d, show, q]);
  const off = d.totals.sheetResult !== null ? d.totals.sheetResult - d.totals.result : 0;
  return (
    <Card title={`Lots (${d.totals.lots})`}>
      <p className="text-sm leading-relaxed text-slate-700">
        Paid {money(d.totals.paid)}, got back {money(d.totals.sold)} so far. Scored lots add up to <b className={plClass(d.totals.result)}>{money(d.totals.result, { sign: true })}</b>
        {Math.abs(off) > 1 ? `, not the ${money(d.totals.sheetResult)} your sheet shows. The reasons are below.` : '.'} Trades count at trade value.
      </p>
      <Warnings items={d.warnings} />
      <div className="mt-4 flex flex-wrap gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 p-1 text-sm">
          {(['all', 'open', 'lost'] as const).map((v) => <button key={v} onClick={() => setShow(v)} className={cn('rounded-lg px-3 py-1.5 font-medium', show === v ? 'bg-brand-600 text-white' : 'text-slate-600')}>{{ all: 'All', open: 'Cards left', lost: 'Lost money' }[v]}</button>)}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search lot or card" className="min-w-[10rem] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400" />
      </div>
      <ul className="mt-3 divide-y divide-slate-200">
        {list.map((l: Lot) => {
          const left = l.items.filter((i) => i.status === 'open').length;
          return (
            <li key={l.row}>
              <button className="flex w-full items-center justify-between gap-3 py-2.5 text-left" aria-expanded={open === l.row} onClick={() => setOpen(open === l.row ? null : l.row)}>
                <span className="min-w-0"><span className="block truncate text-sm text-slate-900">{l.name}</span><span className="text-xs text-slate-500">paid {money(l.paid)} · got {money(l.sold)}{left ? ` · ${left} not sold` : ''}</span></span>
                <span className="flex shrink-0 items-center gap-2"><span className={cn('text-sm font-semibold tabular-nums', plClass(l.result))}>{l.result === null ? 'open' : money(l.result, { sign: true })}</span><ChevronDown size={14} className={cn('text-slate-500 transition-transform', open === l.row && 'rotate-180')} /></span>
              </button>
              {open === l.row && (
                <ul className="mb-3 space-y-1 rounded-xl bg-slate-50 p-3 text-sm">
                  {l.items.length === 0 && <li className="text-slate-500">No cards listed.</li>}
                  {l.items.map((i) => <li key={i.row} className="flex justify-between gap-3"><span className="text-slate-700">{i.name}</span><span className="tabular-nums text-slate-600">{i.amount !== null ? `${money(i.amount)} ` : ''}{STATUS[i.status]}</span></li>)}
                  <li className="pt-1 text-xs text-slate-500">Row {l.row} of your sheet</li>
                </ul>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="py-6 text-center text-sm text-slate-500">No lots match.</li>}
      </ul>
    </Card>
  );
}
