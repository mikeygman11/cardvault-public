'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { CalendarPlus, Pencil, Plus, Radio } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Modal from '@/components/ui/Modal';
import QuickActions from '@/components/ledger/QuickActions';
import ShowResults from '@/components/ledger/ShowResults';
import { useBooks } from '@/components/ledger/money';
import { money, plClass, todayLocal, toNumberOrNull } from '@/components/ledger/format';
import { api, fetcher } from '@/lib/fetcher';
import { DEFAULT_SALES_TAX_RATE } from '@/lib/ledger/constants';
import type { ShowPl, ShowTally } from '@/lib/ledger/metrics';
import type { MissedShow, ShowCashFlow } from '@/lib/ledger/shows';
import { cn } from '@/lib/utils';

interface LateSale { id: number; date: string; proceeds: number; realizedPl: number; cardId: number; cardName: string; venue: string | null }
interface ShowRow {
  id: number; name: string; startDate: string; endDate: string; pl: ShowPl;
  cash: ShowCashFlow & { start: number | null; counted: number | null };
  cashIn: number | null; cashOut: number | null; cashNotes: string | null; lateSales: LateSale[];
}

export default function ShowsPage() {
  const { data: shows, isLoading, mutate } = useSWR<ShowRow[]>('/api/ledger/shows', fetcher, {
    refreshInterval: (rows) => (rows?.some((s) => s.startDate <= todayLocal() && todayLocal() <= s.endDate) ? 30_000 : 0),
  });
  const [editing, setEditing] = useState<ShowRow | 'new' | null>(null);
  const today = todayLocal();
  const live = shows?.find((s) => s.startDate <= today && today <= s.endDate);

  if (isLoading) return <LoadingSpinner fullPage />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" onClick={() => setEditing('new')}><Plus size={14} /> Add show</Button>
        <QuickActions onDone={() => mutate()} />
      </div>

      {live ? <LiveTally show={live} onSaved={() => mutate()} /> : (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          No show today. Add the show before you go and everything you log that day is tallied here live.
        </p>
      )}

      <ShowResults />

      <MissedShows onAdded={() => mutate()} />

      {!!shows?.length && <h2 className="pt-2 text-base font-semibold text-slate-900">Cards at each show</h2>}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {(shows ?? []).map((s) => (
          <Card key={s.id} padding="sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900">{s.name}</p>
                <p className="text-xs text-slate-500">{s.startDate}{s.endDate !== s.startDate ? ` – ${s.endDate}` : ''}</p>
              </div>
              <button onClick={() => setEditing(s)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"><Pencil size={14} /></button>
            </div>
            <BigThree show={s} />
            <p className="mt-3 text-xs text-slate-600">
              Bought {s.pl.purchases.n} for {money(s.pl.purchases.basis)} · {s.pl.trades.n} trade{s.pl.trades.n === 1 ? '' : 's'}
              {s.pl.expenses > 0 && <> · {money(s.pl.expenses)} expenses, taken out of profit</>}
            </p>
            <PcLine pc={s.pl.pc} />
            <CashLeft show={s} onSaved={() => mutate()} />
            {s.pl.platformSales > 0 && <p className="mt-2 text-[11px] text-slate-500">{s.pl.platformSales} platform sale(s) in the window are included above.</p>}
            <RealCash show={s} />
            {s.lateSales.length > 0 && <LateSales show={s} onLinked={() => mutate()} />}
          </Card>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-slate-500">
        Profit is what each card sold or traded for, minus what it cost you, minus show expenses. Personal-collection cards are left out of sales and profit,
        but the cash you spent on them does count in cash left. eBay and other platform sales don&apos;t touch cash.
      </p>

      {editing && <ShowForm show={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => mutate()} />}
    </div>
  );
}

/** PC cards stay out of sales and profit, but a show that was mostly PC shouldn't look empty. */
function PcLine({ pc }: { pc: ShowPl['pc'] }) {
  if (!pc.sales.n && !pc.trades.n && !pc.bought) return null;
  const pl = pc.sales.pl + pc.trades.pl;
  const parts = [
    pc.sales.n > 0 && `sold ${pc.sales.n} for ${money(pc.sales.proceeds)}`,
    pc.trades.n > 0 && `traded ${pc.trades.n}`,
    pc.bought > 0 && `bought ${pc.bought} for ${money(pc.boughtBasis)}`,
  ].filter(Boolean).join(', ');
  return (
    <p className="mt-1 text-xs text-slate-600">
      Plus PC cards: {parts}{(pc.sales.n > 0 || pc.trades.n > 0) && <>. PC profit <span className={plClass(pl)}>{money(pl, { sign: true })}</span></>}.
    </p>
  );
}

const profit = (s: ShowRow) => s.pl.realizedPl - s.pl.expenses;
const cashChange = (s: ShowRow) => s.cash.in - s.cash.out;

/** Sales, profit, cash left: the three numbers that matter. */
function BigThree({ show: s }: { show: ShowRow }) {
  const left = s.cash.start === null ? null : s.cash.start + cashChange(s);
  // Real bank numbers beat an estimate from logged cards.
  const bank = s.cashIn === null && s.cashOut === null ? null : (s.cashIn ?? 0) - (s.cashOut ?? 0);
  const cells = [
    { label: 'Sales', value: money(s.pl.sales.proceeds), sub: `${s.pl.sales.n} cards`, cls: 'text-slate-900' },
    { label: 'Profit', value: money(profit(s), { sign: true }), sub: 'sales and trades', cls: plClass(profit(s)) },
    left !== null
      ? { label: 'Cash left', value: money(left), sub: `${money(cashChange(s), { sign: true })} at the show`, cls: left < 0 ? 'text-red-700' : 'text-slate-900' }
      : bank !== null
        ? { label: 'Cash made', value: money(bank, { sign: true }), sub: 'from your bank', cls: plClass(bank) }
        : { label: 'Cash change', value: money(cashChange(s), { sign: true }), sub: 'add starting cash', cls: plClass(cashChange(s)) },
  ];
  return (
    <dl className="mt-3 grid grid-cols-3 gap-2">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0">
          <dt className="text-xs text-slate-600">{c.label}</dt>
          <dd className={cn('text-base font-bold tabular-nums sm:text-xl', c.cls)}>{c.value}</dd>
          <dd className="text-[11px] text-slate-500">{c.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Where the cash number comes from, with the two amounts only the owner knows. */
function CashLeft({ show: s, onSaved }: { show: ShowRow; onSaved: () => unknown }) {
  const c = s.cash;
  const left = c.start === null ? null : c.start + cashChange(s);
  const off = left !== null && c.counted !== null ? Math.round((c.counted - left) * 100) / 100 : null;
  return (
    <div className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <CashInput key={`s${c.start}`} label="Cash I brought" value={c.start} showId={s.id} field="startCash" onSaved={onSaved} />
        <CashInput key={`e${c.counted}`} label="Cash I counted after" value={c.counted} showId={s.id} field="endCash" onSaved={onSaved} />
      </div>
      <p className="text-xs text-slate-600">
        From your logged cards: cash in {money(c.in)}, cash out {money(c.out)}.
        {(c.digitalIn > 0 || c.digitalOut > 0) && <> Also {money(c.digitalIn)} in and {money(c.digitalOut)} out by Zelle, Venmo, card and so on.</>}
        {c.assumedCash > 0 && <> {c.assumedCash} {c.assumedCash === 1 ? 'entry has' : 'entries have'} no payment method, so {c.assumedCash === 1 ? 'it counts' : 'they count'} as cash.</>}
      </p>
      {off !== null && (
        <p className={cn('text-xs', Math.abs(off) < 1 ? 'text-emerald-700' : 'text-amber-700')}>
          {Math.abs(off) < 1 ? 'Your count matches.' : `You counted ${money(Math.abs(off))} ${off > 0 ? 'more' : 'less'} than expected, so something may not be logged.`}
        </p>
      )}
      {c.unlinkedTrades > 0 && (
        <p className="text-xs text-amber-700">
          {c.unlinkedTrades} trade{c.unlinkedTrades === 1 ? ' has' : 's have'} no cards paired yet. What you got may be counted as cash you spent.{' '}
          <Link href={`/trades?filter=unlinked&q=${s.startDate === s.endDate ? s.startDate : s.startDate.slice(0, 7)}`} className="font-semibold underline">Pair them</Link>
        </p>
      )}
    </div>
  );
}

function CashInput({ label, value, showId, field, onSaved }: { label: string; value: number | null; showId: number; field: 'startCash' | 'endCash'; onSaved: () => unknown }) {
  const [v, setV] = useState(value === null ? '' : String(value));
  const [state, setState] = useState<'idle' | 'saving' | string>('idle');
  async function save() {
    const next = toNumberOrNull(v);
    if (next === value) return;
    setState('saving');
    try {
      await api(`/api/ledger/shows/${showId}/cash`, 'PATCH', { [field]: next });
      await onSaved();
      setState('idle');
    } catch (e) {
      setState(e instanceof Error ? e.message : 'Not saved');
    }
  }
  return (
    <label className="block">
      <span className="text-xs text-slate-600">{label}</span>
      <span className="relative mt-1 block">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">$</span>
        <input inputMode="decimal" value={v} disabled={state === 'saving'} onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ''))} onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-6 pr-2 tabular-nums text-slate-900" />
      </span>
      {state !== 'idle' && state !== 'saving' && <span className="text-xs text-red-700">{state}</span>}
    </label>
  );
}

/** Days with show-sized selling and buying but no show. One tap adds it. */
function MissedShows({ onAdded }: { onAdded: () => unknown }) {
  const { data, mutate } = useSWR<MissedShow[]>('/api/ledger/shows/missed', fetcher);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const budget = useBooks().data?.shows ?? [];
  if (!data?.length) return null;
  const when = (m: MissedShow) => {
    const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', o);
    const a = f(m.startDate, { month: 'short', day: 'numeric' });
    return m.startDate === m.endDate ? a : `${a}–${f(m.endDate, m.startDate.slice(0, 7) === m.endDate.slice(0, 7) ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
  };
  async function act(m: MissedShow, fn: () => Promise<unknown>) {
    setBusy(m.startDate);
    setErr(null);
    try {
      await fn();
      await Promise.all([mutate(), onAdded()]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }
  return (
    <Card title={`${data.length} show${data.length === 1 ? '' : 's'} you may have missed`}>
      <p className="text-sm leading-relaxed text-slate-700">
        You sold and bought a lot on these days, but no show is logged. Adding one moves that day&apos;s sales and buys onto it, and <b className="text-slate-900">its sales start counting toward the sales tax you owe</b>. You can undo it from Activity.
      </p>
      <ul className="mt-3 divide-y divide-slate-200">
        {(all ? data : data.slice(0, 4)).map((m) => (
          <li key={m.startDate} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-52">
              <p className="text-sm font-semibold text-slate-900">{when(m)}</p>
              <p className="text-xs text-slate-600">{m.sales} sales, {money(m.proceeds)} · bought {m.bought} · about {money((m.taxable * DEFAULT_SALES_TAX_RATE) / 100)} tax</p>
              {budget.some((b) => b.month === m.startDate.slice(0, 7)) && (
                <p className="mt-1 flex flex-wrap gap-1.5 text-xs text-slate-600">In your budget that month:
                  {budget.filter((b) => b.month === m.startDate.slice(0, 7)).map((b) => <button key={b.id} onClick={() => setNames({ ...names, [m.startDate]: b.name })} className="font-semibold text-brand-700 hover:underline">{b.name}</button>)}
                </p>
              )}
            </div>
            <input aria-label={`Show name for ${when(m)}`} value={names[m.startDate] ?? `Show ${when(m)}`} onChange={(e) => setNames({ ...names, [m.startDate]: e.target.value })} className="min-w-0 flex-1 basis-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900" />
            <div className="flex gap-2">
              <Button size="sm" loading={busy === m.startDate} disabled={busy !== null} onClick={() => act(m, () => api('/api/ledger/shows', 'POST', { name: (names[m.startDate] ?? '').trim() || `Show ${when(m)}`, startDate: m.startDate, endDate: m.endDate, claimRows: true }))}><CalendarPlus size={14} /> Add</Button>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => act(m, () => api('/api/ledger/shows/missed', 'POST', { startDate: m.startDate }))}>Not a show</Button>
            </div>
          </li>
        ))}
      </ul>
      {data.length > 4 && <button onClick={() => setAll(!all)} className="text-sm font-semibold text-brand-700 hover:underline">{all ? 'Show fewer' : `Show all ${data.length}`}</button>}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </Card>
  );
}

function LiveTally({ show, onSaved }: { show: ShowRow; onSaved: () => unknown }) {
  const { data: t } = useSWR<ShowTally & { since: string }>(`/api/ledger/shows/tally?showId=${show.id}&text=${encodeURIComponent(show.name)}`, fetcher, { refreshInterval: 30_000 });
  return (
    <Card variant="highlight">
      <div className="flex items-center gap-2 text-amber-700">
        <Radio size={16} className="animate-pulse" />
        <p className="font-semibold">{show.name}: live</p>
      </div>
      {!t ? <LoadingSpinner /> : (
        <>
          <BigThree show={show} />
          <p className="mt-2 text-xs text-slate-600">Bought {t.bought.n} cards for {money(t.bought.total)}{t.sold.salesTax > 0 ? ` · tax collected ${money(t.sold.salesTax)}` : ''}. Updates every 30 seconds.</p>
          <CashLeft show={show} onSaved={onSaved} />
          {t.byPaymentMethod.length > 0 && (
            <div className="mt-3 space-y-1 border-t border-amber-500/20 pt-2 text-sm">
              {t.byPaymentMethod.map((p) => (
                <div key={p.method} className="flex justify-between"><span className="text-slate-600">{p.method}</span><span className="tabular-nums">in {money(p.in)} · out {money(p.out)}</span></div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function RealCash({ show: s }: { show: ShowRow }) {
  if (s.cashIn === null && s.cashOut === null) {
    return null;
  }
  const net = (s.cashIn ?? 0) - (s.cashOut ?? 0);
  return (
    <div className="mt-3 border-t border-slate-200 pt-2">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">Real cash (bank)</p>
      <dl className="mt-1 grid grid-cols-2 gap-y-0.5 text-sm">
        <dt className="text-slate-600">In / out</dt><dd className="text-right tabular-nums">{money(s.cashIn ?? 0)} / {money(s.cashOut ?? 0)}</dd>
        <dt className="text-slate-600">Net</dt><dd className={cn('text-right font-semibold tabular-nums', plClass(net))}>{money(net, { sign: true })}</dd>
      </dl>
      {s.cashNotes && <p className="mt-1 text-[11px] text-slate-500">{s.cashNotes}</p>}
    </div>
  );
}

/** Sales Card Ladder dated a day or two after the show: tick and link them to it. */
function LateSales({ show, onLinked }: { show: ShowRow; onLinked: () => void }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(show.lateSales.map((d) => d.id)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = show.lateSales.filter((d) => picked.has(d.id)).reduce((a, d) => a + d.proceeds, 0);
  const toggle = (id: number) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function link() {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/ledger/shows/${show.id}/link`, 'POST', { disposalIds: Array.from(picked) });
      onLinked();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
      <button onClick={() => setOpen((o) => !o)} className="w-full text-left text-xs text-amber-800">
        {show.lateSales.length} sale(s) logged in the 3 days after this show ({money(show.lateSales.reduce((a, d) => a + d.proceeds, 0))}), not linked to it. {open ? 'Hide' : 'Review'}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-[11px] text-slate-600">Card Ladder dates a sale on the day you logged it. Untick any that weren&apos;t from this show (eBay, Whatnot and PC sales are already left out).</p>
          <ul className="max-h-52 overflow-auto space-y-1 text-xs">
            {show.lateSales.map((d) => (
              <li key={d.id}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={picked.has(d.id)} onChange={() => toggle(d.id)} />
                  <span className="flex-1 text-slate-700">{d.date} · #{d.cardId} {d.cardName}{d.venue ? ` · ${d.venue}` : ''}</span>
                  <span className="tabular-nums text-slate-600">{money(d.proceeds)}</span>
                </label>
              </li>
            ))}
          </ul>
          {err && <p className="text-xs text-red-700">{err}</p>}
          <Button size="sm" loading={busy} disabled={picked.size === 0} onClick={link}>Link {picked.size} to {show.name} ({money(total)})</Button>
        </div>
      )}
    </div>
  );
}

function ShowForm({ show, onClose, onSaved }: { show: ShowRow | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(show?.name ?? '');
  const [start, setStart] = useState(show?.startDate ?? todayLocal());
  const [end, setEnd] = useState(show?.endDate ?? '');
  const [claim, setClaim] = useState(!show);
  const [cashIn, setCashIn] = useState(show?.cashIn === null || show?.cashIn === undefined ? '' : String(show.cashIn));
  const [cashOut, setCashOut] = useState(show?.cashOut === null || show?.cashOut === undefined ? '' : String(show.cashOut));
  const [cashNotes, setCashNotes] = useState(show?.cashNotes ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const cls = 'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900';

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const body = {
        name, startDate: start, endDate: end || start, claimRows: claim,
        cashIn: toNumberOrNull(cashIn), cashOut: toNumberOrNull(cashOut), cashNotes: cashNotes || null,
      };
      await (show ? api(`/api/ledger/shows/${show.id}`, 'PATCH', body) : api('/api/ledger/shows', 'POST', body));
      onSaved();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={show ? 'Edit show' : 'Add show'} size="md">
      <div className="space-y-3">
        <label className="block space-y-1"><span className="text-xs text-slate-600">Name</span><input className={cls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Bordentown Oct" autoFocus /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1"><span className="text-xs text-slate-600">First day</span><input type="date" className={cls} value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="block space-y-1"><span className="text-xs text-slate-600">Last day</span><input type="date" className={cls} value={end} onChange={(e) => setEnd(e.target.value)} placeholder="same day" /></label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1"><span className="text-xs text-slate-600">Real cash in (brought home)</span><input inputMode="decimal" className={cls} value={cashIn} onChange={(e) => setCashIn(e.target.value)} placeholder="from your bank" /></label>
          <label className="block space-y-1"><span className="text-xs text-slate-600">Real cash out (fees, buys)</span><input inputMode="decimal" className={cls} value={cashOut} onChange={(e) => setCashOut(e.target.value)} placeholder="from your bank" /></label>
        </div>
        <label className="block space-y-1"><span className="text-xs text-slate-600">Cash notes</span><input className={cls} value={cashNotes} onChange={(e) => setCashNotes(e.target.value)} placeholder="e.g. includes the shared Elks deposit" /></label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={claim} onChange={(e) => setClaim(e.target.checked)} />
          <span>Assign sales and purchases already logged on these dates (that aren&apos;t assigned to another show) to this show</span>
        </label>
        {err && <p className="text-sm text-red-700">{err}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={saving} onClick={save}>Save</Button></div>
      </div>
    </Modal>
  );
}
