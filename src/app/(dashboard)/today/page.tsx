'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { ExternalLink, RefreshCw, Send, Trash2, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { CardThumb } from '@/components/ledger/CardPhotos';
import Portfolio from '@/components/ledger/Portfolio';
import SheetSyncChip from '@/components/ledger/SheetSyncChip';
import { money, plClass } from '@/components/ledger/format';
import { api, fetcher, upload } from '@/lib/fetcher';
import type { GroupMove, MarketRead } from '@/lib/ledger/cardMarket';
import type { Outlook, Deal, PlayerIdea, SellIdea } from '@/lib/ledger/suggest';
import { cn } from '@/lib/utils';

interface Holdings { n: number; basis: number; value: number; unrealized: number }
interface Report { outlook?: Outlook[]; date: string; portfolio: { business: Holdings; pc: Holdings }; market: MarketRead; valuesAsOf: string | null; sell: SellIdea[]; players: PlayerIdea[]; deals: Deal[]; ebay: { configured: boolean; searched: number; listings: number } }
interface Sent { channel: string; state: 'sent' | 'off' | 'failed'; detail: string }
interface Data { report: Report | null; updatedAt: string | null; sent: Sent[] | null; channels: { channel: string; ready: boolean; needs: string[] }[] }

const title = (s: string) => s.replace(/(^|[\s.'-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
const percent = (x: number, digits = 0) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(digits)}%`;

import Predictions from '@/components/ledger/Predictions';

export default function TodayPage() {
  const [tab, setTab] = useState('My stats');
  useEffect(() => { if (window.location.hash === '#predictions') setTab('Predictions'); }, []);
  return <div className="max-w-5xl space-y-5">
    <nav aria-label="Today" className="flex gap-2">
      {['My stats', 'Predictions'].map(name => <button key={name} aria-pressed={tab === name}
        onClick={() => { setTab(name); window.history.replaceState(null, '', name === 'Predictions' ? '#predictions' : window.location.pathname); }} className={cn('rounded-lg px-4 py-3 text-sm font-semibold',
          tab === name ? 'bg-brand-700 text-white' : 'bg-white text-brand-700')}>{name}</button>)}
    </nav>
    {tab === 'My stats' ? <Portfolio /> : <><Predictions /><ReportPanel /></>}
  </div>;
}

function ReportPanel() {
  const { data, error, mutate } = useSWR<Data>('/api/ledger/report', fetcher);
  const [busy, setBusy] = useState<'run' | 'send' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [allSells, setAllSells] = useState(false);

  async function run(send: boolean) {
    setBusy(send ? 'send' : 'run');
    setMsg(null);
    try {
      const r = await api<{ sent: Sent[] | null }>('/api/ledger/report', 'POST', { send });
      await mutate();
      if (send) {
        const ok = r.sent?.filter((s) => s.state === 'sent').map((s) => s.channel) ?? [];
        const bad = r.sent?.filter((s) => s.state === 'failed') ?? [];
        setMsg({ ok: ok.length > 0 && !bad.length, text: [ok.length ? `Sent by ${ok.join(' and ')}.` : 'Not sent: no channel is set up yet.', ...bad.map((b) => `${b.channel} failed: ${b.detail}`)].join(' ') });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
    } finally {
      setBusy(null);
    }
  }

  if (error) return <p className="text-red-700">{error.message}</p>;
  if (!data) return <LoadingSpinner fullPage />;
  const r = data.report;
  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button variant={r ? 'secondary' : 'primary'} loading={busy === 'run'} disabled={!!busy} onClick={() => run(false)}><RefreshCw size={16} /> {r ? 'Refresh' : 'Build my first report'}</Button>
      {r && <Button loading={busy === 'send'} disabled={!!busy} onClick={() => run(true)}><Send size={16} /> Send to my phone</Button>}
    </div>
  );
  if (!r) return <div className="max-w-5xl space-y-5"><p className="text-slate-700">A daily list of cards to buy and sell, from your own results, your Card Ladder values and live eBay listings.</p>{actions}{msg && <p className="text-red-700">{msg.text}</p>}</div>;

  const old = r.valuesAsOf ? Math.round((Date.now() - Date.parse(r.valuesAsOf)) / 86_400_000) : null;
  return (
    <div className="max-w-5xl space-y-5">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">What to buy and sell</h2>
        {actions}
      </div>
      {msg && <p className={cn('rounded-lg px-3 py-2 text-sm', msg.ok ? 'bg-emerald-500/10 text-emerald-700' : 'bg-amber-500/10 text-amber-800')}>{msg.text}</p>}
      {old !== null && old > 10 && (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800">Card Ladder values are {old} days old ({r.valuesAsOf}). <Link href="/reconcile" className="font-semibold underline">Upload a fresh export</Link> for better picks.</p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Buy" className="self-start">
          {r.deals.length === 0 && <p className="text-sm text-slate-600">{r.ebay.configured ? `No listing cleared the bar. Checked ${r.ebay.listings.toLocaleString()} listings.` : 'eBay scanning is off. Add your eBay keys in Vercel.'}</p>}
          <ul className="divide-y divide-slate-200">
            {r.deals.map((d) => (
              <li key={d.listingId ?? d.title} className="flex gap-3 py-3 first:pt-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- eBay thumbnail */}
                {d.imageUrl && <img src={d.imageUrl.replace('s-l1600', 's-l225')} alt="" loading="lazy" className="h-24 w-[4.25rem] shrink-0 rounded-md border border-slate-300 object-cover" />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    {d.url ? <a href={d.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-slate-900 hover:text-brand-700">{d.title} <ExternalLink size={11} className="inline" /></a> : <p className="text-sm text-slate-900">{d.title}</p>}
                    <span className="shrink-0 text-right text-sm font-bold tabular-nums text-slate-900">{money(d.price)}{d.auction && <span className="block text-[11px] font-normal text-amber-700">auction</span>}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{d.why}</p>
                </div>
              </li>
            ))}
          </ul>
          {r.ebay.configured && r.deals.length > 0 && <p className="mt-2 text-xs text-slate-500">From {r.ebay.listings.toLocaleString()} live listings. These are asking prices, not sales, so check recent sales and photos before buying.</p>}
          <Watches />
        </Card>

        <Card title="Sell" className="self-start">
          {r.sell.length === 0 && <p className="text-sm text-slate-600">Nothing stands out today.</p>}
          <ul className="divide-y divide-slate-200">{(allSells ? r.sell : r.sell.slice(0, 6)).map((s) => <SellRow key={s.cardId} s={s} onGone={() => mutate({ ...data, report: { ...r, sell: r.sell.filter((x) => x.cardId !== s.cardId) } }, false)} />)}</ul>
          {r.sell.length > 6 && <button onClick={() => setAllSells(!allSells)} className="mt-2 text-sm font-semibold text-brand-700 hover:underline">{allSells ? 'Show fewer' : `Show all ${r.sell.length}`}</button>}
        </Card>
      </div>

      {!!r.outlook?.length && <Card title="Outlook by next export">
        <p className="mb-3 text-sm text-slate-600">Median estimates for your Business cards. These do not change recorded values.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['player', 'type'] as const).map(group => <div key={group}>
            <h3 className="text-sm font-semibold">{group === 'player' ? 'Players' : 'Card types'}</h3>
            {r.outlook?.filter(g => g.group === group).slice(0, 6).map(g =>
              <div className="flex justify-between gap-2 border-b py-2 text-sm" key={g.name}>
                <span>{title(g.name)} ({g.count} cards)</span><b className={plClass(g.change)}>{percent(g.change, 1)}</b>
              </div>)}
          </div>)}
        </div>
      </Card>}
      {r.players.length > 0 && (
        <Card title="Players that make you money">
          <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {r.players.map((p) => <li key={p.name}><Link href={`/inventory?status=all&q=${encodeURIComponent(p.name)}`} className="text-sm font-medium text-slate-900 hover:text-brand-700">{title(p.name)}</Link><p className="text-xs leading-relaxed text-slate-600">{p.reasons.join('. ')}.</p></li>)}
          </ul>
        </Card>
      )}

      <Market m={r.market} onHistory={() => run(false)} />

      <Card title="Where updates go">
        <ul className="space-y-2 text-sm">
          {data.channels.map((c) => <li key={c.channel} className="flex flex-wrap justify-between gap-2"><span className="capitalize text-slate-800">{c.channel}</span><span className={c.ready ? 'text-emerald-700' : 'text-slate-600'}>{c.ready ? 'On, every morning' : `Off. Needs ${c.needs.join(', ')}`}</span></li>)}
          <li className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-800">Google Sheet</span><SheetSyncChip /></li>
        </ul>
      </Card>
    </div>
  );
}

function SellRow({ s, onGone }: { s: SellIdea; onGone: () => void }) {
  return (
    <li className="flex gap-3 py-3 first:pt-0">
      <CardThumb cardId={s.cardId} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <Link href={`/inventory/${s.cardId}`} className="text-sm font-medium text-slate-900 hover:text-brand-700">{s.cardName}</Link>
          <span className={cn('shrink-0 text-sm font-bold tabular-nums', plClass(s.gain))}>{money(s.gain, { sign: true })}</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-600"><span className="font-semibold text-slate-800">{s.action}.</span> {s.reasons.filter((reason) => !reason.includes(': expects ')).join('. ')}.</p>
      </div>
      <button title="Keeping this one: stop suggesting it" aria-label={`Stop suggesting #${s.cardId}`} onClick={async () => { await api('/api/ledger/dismiss', 'POST', { cardId: s.cardId }); onGone(); }} className="self-start rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><X size={14} /></button>
    </li>
  );
}

function Watches() {
  const { data, mutate } = useSWR<{ id: number; query: string; maxPrice: string }[]>('/api/ledger/targets', fetcher);
  const [q, setQ] = useState('');
  const [max, setMax] = useState('');
  const [err, setErr] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await api('/api/ledger/targets', 'POST', { query: q, maxPrice: max });
      setQ('');
      setMax('');
      await mutate();
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Failed');
    }
  }
  const cls = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400';
  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <p className="text-sm font-semibold text-slate-800">Watch eBay for a card</p>
      {(data ?? []).map((t) => (
        <div key={t.id} className="mt-2 flex items-center justify-between gap-2 text-sm text-slate-700">
          <span className="min-w-0 truncate">{t.query}, under {money(t.maxPrice)}</span>
          <button aria-label={`Stop watching ${t.query}`} onClick={async () => { await api(`/api/ledger/targets?id=${t.id}`, 'DELETE'); await mutate(); }} className="rounded p-1 text-slate-500 hover:bg-slate-100"><Trash2 size={14} /></button>
        </div>
      ))}
      <form onSubmit={add} className="mt-2 flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="2018 Topps Update Soto PSA 10" aria-label="What to watch for" className={cn(cls, 'min-w-[10rem] flex-1')} />
        <input value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="Max $" aria-label="Highest price" className={cn(cls, 'w-24')} />
        <Button type="submit" variant="secondary" disabled={q.trim().length < 3 || !max}>Watch</Button>
      </form>
      {err && <p className="mt-1 text-sm text-red-700">{err}</p>}
    </div>
  );
}

function Market({ m, onHistory }: { m: MarketRead; onHistory: () => void }) {
  return (
    <Card title="Card market">
      {!m.ready ? <p className="text-sm text-slate-700">Upload more Card Ladder history to see which players are rising or falling.</p> : (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-700">
            From your own cards&apos; Card Ladder values, the latest stretch was <b className="text-slate-900">{m.regime!.label.toLowerCase()}</b>: {Math.round(m.regime!.breadth * 100)}% of the cards that moved went up.
          </p>
          <div className="grid gap-5 sm:grid-cols-2">
            <Movers title="Players rising" rows={m.players.filter((p) => p.change > 0.005).slice(0, 6)} />
            <Movers title="Players falling" rows={m.players.filter((p) => p.change < -0.005).slice(-6).reverse()} />
          </div>
        </div>
      )}
      <HistoryUpload onDone={onHistory} />
    </Card>
  );
}

function Movers({ title: t, rows }: { title: string; rows: GroupMove[] }) {
  return (
    <div>
      <p className="mb-1 text-sm font-semibold text-slate-800">{t}</p>
      {rows.length === 0 && <p className="text-sm text-slate-500">None.</p>}
      {rows.map((r) => <p key={r.name} className="flex justify-between gap-3 text-sm text-slate-700"><span>{title(r.name)} <span className="text-slate-500">{r.cards} cards</span></span><span className={cn('tabular-nums', plClass(r.change))}>{percent(r.change)}</span></p>)}
    </div>
  );
}

function HistoryUpload({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<string | null>(null);
  async function send(files: File[]) {
    const pick = files.filter((f) => f.name.startsWith('Collection'));
    if (!pick.length) return setState('Pick your "Collection - Card Ladder" files.');
    try {
      // Small batches: Vercel limits the size of one upload.
      for (let i = 0; i < pick.length; i += 20) {
        setState(`Reading ${Math.min(i + 20, pick.length)} of ${pick.length}…`);
        const form = new FormData();
        const batch = pick.slice(i, i + 20);
        batch.forEach((f) => form.append('files', f));
        form.append('dates', JSON.stringify(batch.map((f) => new Date(f.lastModified).toLocaleDateString('en-CA'))));
        await upload('/api/ledger/values', form);
      }
      setState(`Added ${pick.length} exports.`);
      onDone();
    } catch (e) {
      setState(e instanceof Error ? e.message : 'Upload failed');
    }
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4 text-sm text-slate-600">
      <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>Add old Card Ladder exports</Button>
      <span>{state ?? 'Each one adds price history to learn from. It never changes your cards.'}</span>
      <input ref={input} type="file" accept=".csv" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) void send(Array.from(e.target.files)); e.target.value = ''; }} />
    </div>
  );
}
