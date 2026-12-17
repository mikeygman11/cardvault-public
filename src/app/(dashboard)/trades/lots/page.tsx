'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import CardFace from '@/components/ledger/CardFace';
import { money, toNumberOrNull } from '@/components/ledger/format';
import { api, fetcher } from '@/lib/fetcher';
import { lotNote, type LotTrade } from '@/lib/ledger/lotTrades';

interface Data { hasLots: boolean; trades: LotTrade[] }
const URL = '/api/ledger/trades/from-lots';

export default function LotTradesPage() {
  const { data, error, mutate } = useSWR<Data>(URL, fetcher);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      setMsg(await fn());
      await mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-red-700">{error.message}</p>;
  if (!data) return <LoadingSpinner fullPage />;
  const sure = data.trades.filter((t) => t.sure);
  const taxed = sure.filter((t) => t.changesSales).length;

  const pairSure = () => run(async () => {
    const r = await api<{ paired: number; failed: { name: string; why: string }[] }>(URL, 'POST', { pair: sure.map((t) => t.key) });
    return `Paired ${r.paired} trade${r.paired === 1 ? '' : 's'}.${r.failed.map((f) => ` ${f.name}: ${f.why}.`).join('')}`;
  });

  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/trades" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"><ArrowLeft size={14} /> Trades</Link>
      <h1 className="text-xl font-bold text-slate-900">Trades in your Lots sheet</h1>
      {!data.hasLots ? (
        <p className="text-sm text-slate-700">Upload your Lots sheet on <Link href="/net-cost" className="text-brand-700 hover:underline">Net cost &amp; lots</Link> and the trades in it show up here.</p>
      ) : data.trades.length === 0 ? (
        <p className="text-sm text-slate-700">Every trade I can read from the sheet is paired.</p>
      ) : (
        <p className="text-sm leading-relaxed text-slate-700">
          {data.trades.length} deals in your sheet match cards that left and cards that came in around the same day. Take off any card that&apos;s wrong, then pair it. You can undo any of them from Activity.
        </p>
      )}

      {sure.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.07] p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-800">
            <b>{sure.length} of them add up</b>: names, dates and amounts all agree.
            {taxed > 0 && ` ${taxed} include cards logged as cash sales; pairing makes those trades and takes them off your sales tax.`}
          </p>
          <Button className="shrink-0" loading={busy} onClick={pairSure}>Pair these {sure.length}</Button>
        </div>
      )}
      {msg && <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{msg}</p>}
      {err && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}

      <ul className="space-y-4">
        {data.trades.map((t) => <Deal key={t.key} t={t} busy={busy} run={run} />)}
      </ul>
    </div>
  );
}

function Deal({ t, busy, run }: { t: LotTrade; busy: boolean; run: (fn: () => Promise<string>) => Promise<void> }) {
  const [off, setOff] = useState<Set<number>>(new Set());
  const [cash, setCash] = useState('');
  const out = t.out.filter((c) => !off.has(c.cardId));
  const cameIn = t.in.filter((c) => !off.has(c.cardId));
  const drop = (id: number) => setOff((s) => new Set(s).add(id));
  const sales = out.filter((c) => c.type === 'SALE').length;

  const pair = () => run(async () => {
    const cashPaid = toNumberOrNull(cash) ?? undefined;
    await api('/api/ledger/trades', 'POST', { date: t.date, notes: lotNote(t.key), given: out.map((c) => c.cardId), received: cameIn.map((c) => c.cardId) });
    // The card still went for the same amount; the cash was on top of it.
    if (cashPaid) await api(`/api/ledger/disposals/${out[0].disposalId}`, 'PATCH', { cashPaid, proceeds: out[0].value });
    return `Paired ${t.name}.`;
  });
  const dismiss = () => run(async () => {
    await api(URL, 'POST', { dismiss: t.key });
    return `${t.name} won't be offered again.`;
  });

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-semibold text-slate-900">{t.name}</h2>
        <p className="text-xs text-slate-600">{t.date} · row {t.row}{t.paid !== null && ` · paid ${money(t.paid)}`} · {t.sure ? <span className="text-emerald-700">adds up</span> : <span className="text-amber-700">check this one</span>}</p>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Side title="Out" tone="from-rose-600 to-rose-800">
          {out.map((c) => <Tile key={c.cardId} id={c.cardId} name={c.cardName} onDrop={() => drop(c.cardId)} line={`went for ${money(c.value)}`} why={c.why} />)}
        </Side>
        <Side title="In" tone="from-emerald-600 to-emerald-800">
          {cameIn.map((c) => <Tile key={c.cardId} id={c.cardId} name={c.cardName} onDrop={() => drop(c.cardId)} line={`in at ${money(c.cost)}`} why={`"${c.line}" in your sheet`} />)}
        </Side>
      </div>
      {t.missing.length > 0 && <p className="mt-3 text-xs text-slate-600">In your sheet but not matched to a card: {t.missing.join(', ')}. Add them from the trade after pairing.</p>}
      {t.other.length > 0 && <p className="mt-1 text-xs text-slate-600">Also in your &quot;Paid&quot; cell: {t.other.map((x) => money(x)).join(', ')}. If any of it was cash you added, type it below.</p>}
      {sales > 0 && <p className="mt-1 text-xs text-amber-700">{sales} of these {sales === 1 ? 'is' : 'are'} logged as cash sales now. Pairing makes {sales === 1 ? 'it a trade' : 'them trades'} and takes {sales === 1 ? 'it' : 'them'} off your sales tax.</p>}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <input value={cash} onChange={(e) => setCash(e.target.value)} inputMode="decimal" aria-label="Cash you added" placeholder="Cash you added" className="w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400" />
        <Button size="sm" variant="secondary" disabled={busy} onClick={dismiss}>Not a trade</Button>
        <Button size="sm" disabled={busy || !out.length || !cameIn.length} onClick={pair}>Pair it</Button>
      </div>
    </li>
  );
}

function Side({ title, tone, children }: { title: string; tone: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className={`-skew-x-6 rounded bg-gradient-to-r ${tone} px-2.5 py-1 text-sm font-black uppercase italic text-white`}>{title}</p>
      <div className="mt-2 space-y-2">{children}</div>
    </div>
  );
}

function Tile({ id, name, line, why, onDrop }: { id: number; name: string; line: string; why: string; onDrop: () => void }) {
  return (
    <div className="flex items-start gap-2">
      <CardFace cardId={id} name={name} className="hidden w-12 shrink-0 sm:block" />
      <div className="min-w-0 flex-1 text-xs text-slate-600">
        <Link href={`/inventory/${id}`} className="line-clamp-2 text-sm leading-snug text-slate-900 hover:text-brand-700">{name}</Link>
        <p className="tabular-nums">{line}</p>
        <p className="text-slate-500">{why}</p>
      </div>
      <button onClick={onDrop} aria-label={`Take off ${name}`} className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><X size={14} /></button>
    </div>
  );
}
