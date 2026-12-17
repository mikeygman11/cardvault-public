'use client';

import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { AlertTriangle, ArrowRightLeft, Check, Merge, Plus, Search, Sparkles, Unlink } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Modal from '@/components/ui/Modal';
import CardFace from '@/components/ledger/CardFace';
import RemoveTrade from '@/components/ledger/RemoveTrade';
import PairBox from '@/components/ledger/PairBox';
import TradeBuilder from '@/components/ledger/TradeBuilder';
import { money, plClass } from '@/components/ledger/format';
import { api, fetcher } from '@/lib/fetcher';
import { textMatches } from '@/lib/ledger/search';
import { backToEven, type CashView, type PairOption, type TradeSummary } from '@/lib/ledger/tradeBook';
import { cn } from '@/lib/utils';

interface Book {
  trades: TradeSummary[];
  summary: { trades: number; open: number; closed: number; unlinked: number; putIn: number; realized: number; unrealized: number; leftToSellCount: number; mismatched: number };
  cashView: CashView;
  options: Record<number, PairOption[]>;
}

const STATUS = {
  open: { label: 'Open', cls: 'bg-amber-500/15 text-amber-700', help: 'You still hold cards from this trade' },
  closed: { label: 'Closed', cls: 'bg-emerald-500/15 text-emerald-700', help: 'Everything received has been sold or traded on' },
  unlinked: { label: 'Not linked', cls: 'bg-slate-100 text-slate-700', help: "Link what you received to see this trade's real result" },
} as const;

export default function Page() {
  return (
    <Suspense fallback={<LoadingSpinner fullPage />}>
      <TradesPage />
    </Suspense>
  );
}

function TradesPage() {
  const params = useSearchParams();
  const linked = Number(params.get('trade')) || null;
  const [year, setYear] = useState('');
  type Filter = 'all' | 'open' | 'closed' | 'unlinked' | 'tosell';
  const [chosen, setFilter] = useState<Filter | null>((params.get('filter') as Filter) || (linked ? 'all' : null));
  const [q, setQ] = useState(params.get('q') ?? '');
  const [limit, setLimit] = useState(30);
  // Trades you've just paired stay put, so a second card can go in.
  const [touched, setTouched] = useState<Set<number>>(new Set());
  const [removing, setRemoving] = useState<TradeSummary | null>(null);
  const [removed, setRemoved] = useState('');
  const [tools, setTools] = useState(false);
  const [managing, setManaging] = useState<number | null>(null);
  // Trade builder: null = closed, 'new' = new trade, a trade = add cards to it.
  const [building, setBuilding] = useState<'new' | TradeSummary | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  // ?trade=N (from a card page, or after saving elsewhere): show that trade first.
  const [focus, setFocus] = useState<number | null>(linked);
  const { data, isLoading, mutate } = useSWR<Book>(`/api/ledger/trades${year ? `?year=${year}` : ''}`, fetcher);
  // Nothing open yet: start on the trades that still need their cards.
  const filter: Filter = chosen ?? (data && data.summary.open === 0 && data.summary.unlinked > 0 ? 'unlinked' : 'open');
  // Combine several trades that were really one deal (e.g. a 3-for-1 imported as three trades).
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [combining, setCombining] = useState(false);
  const [combineMsg, setCombineMsg] = useState<string | null>(null);
  const togglePick = (id: number) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sameDay = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const t of data?.trades ?? []) m.set(t.date, [...(m.get(t.date) ?? []), t.id]);
    return m;
  }, [data]);
  async function combine() {
    const ids = Array.from(picked).sort((a, b) => a - b);
    if (ids.length < 2) return;
    setCombining(true);
    setCombineMsg(null);
    try {
      await api(`/api/ledger/trades/${ids[0]}/merge`, 'POST', { tradeIds: ids.slice(1) });
      setCombineMsg(`Combined ${ids.length} trades into trade #${ids[0]}. Undo from Activity if needed.`);
      setFocus(ids[0]);
      setSelecting(false);
      setPicked(new Set());
      await mutate();
    } catch (e) {
      setCombineMsg(e instanceof Error ? e.message : 'Could not combine');
    } finally {
      setCombining(false);
    }
  }
  const { data: lots } = useSWR<{ trades: { sure: boolean }[] }>('/api/ledger/trades/from-lots', fetcher);
  const { data: auto, mutate: mutateAuto } = useSWR<{ cards: number; trades: number }>('/api/ledger/trades/auto-links', fetcher);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearMsg, setClearMsg] = useState<string | null>(null);
  async function clearAuto() {
    setClearing(true);
    try {
      const r = await api<{ unlinked: number }>('/api/ledger/trades/auto-links', 'POST');
      setClearMsg(`Removed ${r.unlinked} automatic link(s). Those trades now show as "Not linked" for you to pair up. Undo from Activity if needed.`);
      setFilter('unlinked');
      await Promise.all([mutate(), mutateAuto()]);
    } catch (e) {
      setClearMsg(e instanceof Error ? e.message : 'Failed');
    } finally {
      setClearing(false);
      setConfirmClear(false);
    }
  }

  const list = useMemo(() => {
    return (data?.trades ?? []).filter(
      (t) =>
        (filter === 'all' || t.status === filter || (filter === 'tosell' && t.leftToSell.length > 0) || (filter === 'unlinked' && touched.has(t.id))) &&
        (!q.trim() || textMatches(q, `#${t.id} ${t.date} ${t.counterparty ?? ''} ${t.given.map((g) => g.cardName).join(' ')} ${t.received.map((r) => r.cardName).join(' ')}`))
    );
  }, [data, filter, q, touched]);

  if (isLoading || !data) return <LoadingSpinner fullPage />;
  const s = data.summary;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button onClick={() => setBuilding('new')}><Plus size={18} /> Add trade</Button>
        <Button variant="secondary" aria-expanded={tools} onClick={() => setTools(!tools)}>{tools ? 'Hide tools' : 'More tools'}</Button>
      </div>
      {tools && <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap gap-2">
          <Link href="/trades/review" className="rounded-xl border px-3 py-2 text-sm font-semibold text-brand-700">Sale or trade?</Link>
          <Button variant="secondary" onClick={() => { setSelecting(v => !v); setPicked(new Set()); }}><Merge size={16} /> {selecting ? 'Cancel' : 'Combine trades'}</Button>
        </div>
      {!!lots?.trades.length && (
        <Link href="/trades/lots" className="flex items-center justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-500/[0.08] px-4 py-3 text-sm text-slate-800 hover:bg-sky-500/[0.14]">
          <span><b>Your Lots sheet explains {lots.trades.length} trade{lots.trades.length === 1 ? '' : 's'}</b> that aren&apos;t paired here yet.</span>
          <span className="shrink-0 font-semibold text-sky-700">Pair them</span>
        </Link>
      )}
      {!!auto?.cards && (
        <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.06] px-4 py-3 text-sm">
          <p className="text-slate-800">
            <b>{auto.cards} card(s)</b> across {auto.trades} trade(s) were linked <b>automatically</b> by matching dates and amounts, not by you.
            Remove those links to pair your trades up yourself. Links you made, and trades you built, are kept.
          </p>
          {confirmClear ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirmClear(false)}>Cancel</Button>
              <Button size="sm" loading={clearing} onClick={clearAuto}>Yes, remove {auto.cards} automatic links</Button>
            </div>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setConfirmClear(true)}><Unlink size={14} /> Remove automatic links</Button>
          )}
        </div>
      )}
      </div>}
      {removed && <p role="status" className="text-sm text-emerald-800">{removed} <Link href="/activity" className="underline">Undo in Activity</Link></p>}
      {clearMsg && <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{clearMsg}</p>}
      {saved !== null && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">
          Saved trade #{saved}.
        </p>
      )}

      <details className="text-sm"><summary className="cursor-pointer font-semibold text-slate-700">Trade totals ({s.trades})</summary>
      <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Realized from trades" value={money(s.realized, { sign: true })} cls={plClass(s.realized)} sub="cards from trades you've sold" />
        <Kpi label="Unrealized" value={money(s.unrealized, { sign: true })} cls={plClass(s.unrealized)} sub={`${s.leftToSellCount} card(s) still to sell`} />
        <Kpi label="Trades" value={`${s.open} open · ${s.closed} closed`} sub={`${s.trades} total`} />
        <Kpi label="Not linked yet" value={String(s.unlinked)} sub="link what you received" cls={s.unlinked ? 'text-amber-700' : undefined} />
      </div>

      <p className="mt-2 text-xs text-slate-600">Linked trades show gains when you sell the cards you received. P&amp;L uses their value on the trade date.</p>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Trade status" value={filter} onChange={e => { setFilter(e.target.value as Filter); setTouched(new Set()); setLimit(30); }} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
          {(['open', 'tosell', 'unlinked', 'closed', 'all'] as const).map(v => <option key={v} value={v}>
            {v === 'all' ? 'All trades' : v === 'tosell' ? 'Left to sell' : STATUS[v].label}
          </option>)}
        </select>
        <select aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
          <option value="">All years</option>
          {[0, 1, 2].map((i) => String(new Date().getFullYear() - i)).map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <div className="relative flex-1 min-w-[12rem]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trades" aria-label="Search trades" className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder-slate-400" />
        </div>
      </div>

      {filter === 'tosell' ? <LeftToSell trades={list} onOpen={(id) => { setFocus(id); setFilter('all'); }} /> : (
      <ul className="space-y-3">
        {(focus !== null ? [...list.filter((t) => t.id === focus), ...list.filter((t) => t.id !== focus)] : list).slice(0, limit).map((t) => (
          <TradeCard
            key={t.id} t={t} options={data.options[t.id] ?? []}
            onPaired={() => { setTouched((s) => new Set(s).add(t.id)); return mutate(); }} highlight={t.id === focus} onRemove={() => setRemoving(t)} onManage={() => setManaging(t.id)} onAdd={() => setBuilding(t)}
            selecting={selecting} selected={picked.has(t.id)} onToggle={() => togglePick(t.id)}
            sameDayCount={(sameDay.get(t.date)?.length ?? 1) - 1}
            onCombineDay={() => { setSelecting(true); setPicked(new Set(sameDay.get(t.date) ?? [t.id])); setFilter('all'); setQ(t.date); }}
          />
        ))}
        {list.length === 0 && <li className="py-8 text-center text-sm text-slate-500">No trades here.</li>}
        {list.length > limit && <li className="text-center"><Button variant="secondary" onClick={() => setLimit((n) => n + 30)}>Show more ({list.length - limit} left)</Button></li>}
      </ul>
      )}

      {combineMsg && <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{combineMsg}</p>}
      {selecting && (
        <div className="sticky bottom-20 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-600/40 bg-white/95 px-4 py-3 shadow-xl backdrop-blur md:bottom-4">
          <p className="text-sm text-slate-800">{picked.size < 2 ? 'Tick the trades that were one deal.' : `${picked.size} trades selected: they become one deal (trade #${Math.min(...Array.from(picked))}).`}</p>
          <Button variant="secondary" onClick={() => { setSelecting(false); setPicked(new Set()); }}>Cancel</Button>
          <Button loading={combining} disabled={picked.size < 2} onClick={combine}><Merge size={16} /> Combine into one deal</Button>
        </div>
      )}
      {removing && <RemoveTrade trade={removing} close={() => setRemoving(null)} done={deleted => {
        setRemoved(deleted ? 'Deleted trade #' + removing.id + '.' : 'Removed card from trade #' + removing.id + '.');
        setSaved(null);
        setRemoving(null);
        mutate();
      }} />}
      {managing !== null && <ManageTrade id={managing} onClose={() => setManaging(null)} onChanged={() => mutate()} />}
      {building !== null && (
        <TradeBuilder
          addTo={building === 'new' ? null : building}
          onClose={() => setBuilding(null)}
          onSaved={(id) => {
            setBuilding(null);
            setRemoved('');
            setYear('');
            setSaved(id);
            setFocus(id);
            setFilter('all');
            setQ('');
            mutate();
          }}
        />
      )}
    </div>
  );
}

function TradeCard({ t, options, onPaired, onManage, onRemove, onAdd, highlight, selecting, selected, onToggle, sameDayCount, onCombineDay }: {
  t: TradeSummary; options: PairOption[]; onPaired: () => Promise<unknown>; onManage: () => void; onRemove: () => void; onAdd: () => void; highlight?: boolean;
  selecting?: boolean; selected?: boolean; onToggle?: () => void; sameDayCount?: number; onCombineDay?: () => void;
}) {
  const st = STATUS[t.status];
  const [adding, setAdding] = useState(false);

  return (
    <li
      onClick={selecting ? onToggle : undefined}
      className={cn('rounded-xl border bg-slate-50 p-4', selecting && 'cursor-pointer', selected ? 'border-brand-600 ring-1 ring-brand-600/40' : highlight ? 'border-emerald-500/60' : 'border-slate-200')}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          {selecting && <input type="checkbox" readOnly checked={!!selected} className="mt-0.5 h-4 w-4 accent-brand-600" aria-label={`Select trade #${t.id}`} />}
          <div>
          <p className="text-xs text-slate-500">Trade #{t.id} · {t.date}{t.counterparty ? ` · with ${t.counterparty}` : ''}</p>
          <span title={st.help} className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold', st.cls)}>{st.label}</span>
          </div>
        </div>
        <div className="text-right">
          <p className={cn('text-lg font-bold tabular-nums', plClass(t.total))}>
            {t.status !== 'unlinked' && <span className="mr-1 text-xs font-semibold uppercase">{t.status === 'closed' ? (t.total > 0 ? 'Won' : t.total < 0 ? 'Lost' : 'Even') : t.total > 0 ? 'Up' : t.total < 0 ? 'Down' : 'Even'}</span>}
            {t.status === 'unlinked' ? money(t.total, { sign: true }) : money(Math.abs(t.total))}
          </p>

        </div>
      </div>

      <TradeBoard t={t} />
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">
          Details{t.unvalued || Math.abs(t.valueMismatch) >= 0.01 ? <span className="ml-2 text-xs text-amber-800">Check values</span> : null}
        </summary>
        {!selecting && !!sameDayCount && <button onClick={onCombineDay} className="py-2 text-sm text-brand-700">Combine trades from this day</button>}
          <p className="text-[11px] text-slate-500">
            realized {money(t.realized, { sign: true })} · unrealized {money(t.unrealized, { sign: true })}
            {t.received.some((r) => r.rolledIntoTradeId) ? ` · traded on: counted in trade ${Array.from(new Set(t.received.filter((r) => r.rolledIntoTradeId).map((r) => `#${r.rolledIntoTradeId}`))).join(', ')}` : ''}
          </p>
      {t.received.length > 0 && <AtTrade t={t} />}

      {t.leftToSell.length > 0 && (
        <div className="mt-3 rounded-lg bg-slate-50 p-2 text-xs">
          <EvenLine t={t} />
          <p className="mt-1.5 font-semibold text-slate-700">Left to sell</p>
          {t.leftToSell.map((r) => (
            <div key={r.id} className="mt-1 text-slate-600">
              <Link href={`/inventory/${r.id}`} className="block truncate text-slate-700 hover:text-brand-700">#{r.id} {r.cardName}</Link>
              <p>break even at <b className="text-slate-800">{money(r.cost)}</b>{r.value !== null ? <> · worth <span className={plClass(r.value - r.cost)}>{money(r.value)}</span></> : ' · no value set'}</p>
            </div>
          ))}
        </div>
      )}

      {t.unvalued > 0 && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          {t.unvalued} card(s) you got have no current value, so they aren&apos;t counted in the result yet. Set a value on the card (or run a Card Ladder reconcile).
        </p>
      )}
      {Math.abs(t.valueMismatch) >= 0.01 && (
        <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-700">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          The cards received are recorded at {money(t.valueMismatch, { sign: true })} vs the trade&apos;s value, so the tax view counts this trade differently. The result shown here uses what you actually gave up.
        </p>
      )}

      </details>
      {!selecting && <>
        {adding && <PairBox trade={t} options={options} onChanged={onPaired} />}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onAdd}>Edit</Button>
          <Button size="sm" variant="secondary" onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Pair'}</Button>
          <button className="px-1 py-2 text-sm font-medium text-brand-700" onClick={onManage}>Links</button>
          <button className="ml-auto py-2 text-sm font-semibold text-red-700" onClick={onRemove}>Remove</button>
        </div>
      </>}
    </li>
  );
}

/** The deal as a trade screen: cards out on the left, cards in on the right, with pictures. */
function TradeBoard({ t }: { t: TradeSummary }) {
  const paid = t.given.reduce((a, g) => a + g.cashPaid, 0);
  const got = t.given.reduce((a, g) => a + g.cashReceived, 0);
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-4">
      <Team title="Out" side="out" total={<>cost {money(t.putIn)}</>}>
        {t.given.map((g) => <BoardCard key={g.disposalId} id={g.cardId} name={g.cardName}>cost {money(g.cost)}</BoardCard>)}
        {paid > 0 && <Cash amount={paid} />}
      </Team>
      <Team title="In" side="in" total={t.received.length > 0 ? <>{t.received.length} card{t.received.length === 1 ? '' : 's'}</> : null}>
        {t.received.map((r) => (
          <BoardCard key={r.id} id={r.id} name={r.cardName}>
            {r.status === 'HOLDING' ? <span className="text-amber-700">holding</span> : r.rolledIntoTradeId ? `traded on (#${r.rolledIntoTradeId})` : `sold ${money(r.value)}`}
            {r.gain !== null && <span className={cn('ml-1 font-semibold', plClass(r.gain))}>{money(r.gain, { sign: true })}</span>}
          </BoardCard>
        ))}
        {got > 0 && <Cash amount={got} />}
        {t.received.length === 0 && <p className="rounded-lg border-2 border-dashed border-slate-300 px-2 py-6 text-center text-xs text-slate-600">Tap Pair to add cards.</p>}
      </Team>
    </div>
  );
}

function Team({ title, side, total, children }: { title: string; side: 'out' | 'in'; total: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className={cn('flex -skew-x-6 items-baseline justify-between gap-2 rounded bg-gradient-to-r px-2.5 py-1 text-white', side === 'out' ? 'from-rose-600 to-rose-800' : 'from-emerald-600 to-emerald-800')}>
        <span className="text-sm font-black uppercase italic">{title}</span><span className="text-xs tabular-nums">{total}</span>
      </p>
      <div className="mt-2 space-y-2">{children}</div>
    </div>
  );
}

function BoardCard({ id, name, children }: { id: number; name: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center">
      <CardFace cardId={id} name={name} className="w-full shrink-0 min-[480px]:w-24" />
      <div className="min-w-0 text-xs text-slate-600">
        <Link href={`/inventory/${id}`} title={name} className="line-clamp-3 text-sm leading-snug text-slate-900 hover:text-brand-700">{name}</Link>
        <p className="mt-0.5">#{id} · {children}</p>
      </div>
    </div>
  );
}

const Cash = ({ amount }: { amount: number }) => <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm font-bold tabular-nums text-slate-900">+ {money(amount)} cash</p>;

interface Detail {
  trade: TradeSummary;
  candidates: { id: number; cardName: string; costBasis: number; status: string; collection: string }[];
  suggested: number[];
  remaining: number;
  sameDay: { id: number; counterparty: string | null; given: string[]; status: string }[];
}

function ManageTrade({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { data, mutate } = useSWR<Detail>(`/api/ledger/trades/${id}`, fetcher);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [byId, setById] = useState('');
  const [counterparty, setCounterparty] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await mutate();
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  const link = (cardIds: number[], unlink = false) => act(() => api(`/api/ledger/trades/${id}/link`, 'POST', { cardIds, unlink }));

  return (
    <Modal isOpen onClose={onClose} title={`Trade #${id}`} size="xl">
      {!data ? <LoadingSpinner /> : (
        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">Traded with</span>
              <input className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2" value={counterparty ?? data.trade.counterparty ?? ''} onChange={(e) => setCounterparty(e.target.value)}
                onBlur={() => counterparty !== null && act(() => api(`/api/ledger/trades/${id}`, 'PATCH', { counterparty, notes: notes ?? data.trade.notes }))} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-600">Notes</span>
              <input className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2" value={notes ?? data.trade.notes ?? ''} onChange={(e) => setNotes(e.target.value)}
                onBlur={() => notes !== null && act(() => api(`/api/ledger/trades/${id}`, 'PATCH', { counterparty: counterparty ?? data.trade.counterparty, notes }))} />
            </label>
          </div>

          <section>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">Received in this trade</p>
            {data.trade.received.length === 0 && <p className="text-xs text-slate-500">None linked.</p>}
            {data.trade.received.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 py-0.5">
                <span className="truncate">#{r.id} {r.cardName} <span className="text-slate-500">({money(r.cost)} of the trade&apos;s cost)</span></span>
                <button disabled={busy} onClick={() => link([r.id], true)} className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100"><Unlink size={12} /> Unlink</button>
              </div>
            ))}
          </section>

          <section>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                Same-day cards that could be what you got {data.remaining > 0 ? `· ${money(data.remaining)} of value unaccounted for` : ''}
              </p>
              {data.suggested.length > 0 && <Button size="sm" variant="secondary" loading={busy} onClick={() => link(data.suggested)}><Sparkles size={13} /> Link suggested</Button>}
            </div>
            <div className="mt-1 max-h-56 overflow-auto divide-y divide-slate-200">
              {data.candidates.length === 0 && <p className="py-1 text-xs text-slate-500">No unlinked cards acquired that day.</p>}
              {data.candidates.map((c) => (
                <div key={c.id} className={cn('flex items-center justify-between gap-2 py-1', data.suggested.includes(c.id) && 'text-amber-800')}>
                  <span className="truncate">#{c.id} {c.cardName}{c.status !== 'HOLDING' ? ` · ${c.status.toLowerCase()}` : ''}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums text-slate-600">{money(c.costBasis)}</span>
                    <button disabled={busy} onClick={() => link([c.id])} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-100"><Check size={12} /> Received</button>
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input value={byId} onChange={(e) => setById(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="Or link any card by #" className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5" />
              <Button size="sm" disabled={!byId || busy} onClick={() => link([Number(byId)]).then(() => setById(''))}>Link</Button>
            </div>
          </section>

          {data.sameDay.length > 0 && (
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">Other trades the same day</p>
              <p className="text-xs text-slate-500">If they were really one deal (e.g. two cards for one), merge them so the result is right.</p>
              {data.sameDay.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-2 py-1">
                  <span className="truncate">#{o.id}{o.counterparty ? ` · ${o.counterparty}` : ''}: gave {o.given.join(', ')}</span>
                  <button disabled={busy} onClick={() => act(() => api(`/api/ledger/trades/${id}/merge`, 'POST', { tradeIds: [o.id] }))} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-100"><Merge size={12} /> Merge into this one</button>
                </div>
              ))}
            </section>
          )}

          {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-red-700">{err}</p>}
          <p className="text-xs text-slate-500">Every change here is in Activity with undo.</p>
        </div>
      )}
    </Modal>
  );
}

/** "To get back to even you need $X more from these N cards (worth $Y now)." */
function EvenLine({ t }: { t: TradeSummary }) {
  const e = backToEven(t);
  if (e.need <= 0) {
    return <p className="text-emerald-700">Already back to even{e.recovered ? ` (got ${money(e.recovered)} back on ${money(t.putIn)})` : ''}. Whatever the {e.held} card(s) left sell for is profit.</p>;
  }
  const short = e.heldWorth - e.need;
  const moved = e.carriedOut ? <span className="text-slate-500"> ({money(e.carriedOut)} of the cost moved on with cards you traded again)</span> : null;
  return (
    <p className="text-slate-700">
      To get back to even: <b className="text-amber-700">{money(e.need)}</b> more from {e.held} card{e.held === 1 ? '' : 's'}
      {e.recovered ? <span className="text-slate-500"> (got {money(e.recovered)} back of {money(t.putIn)})</span> : null}{moved}.{' '}
      {e.heldWorth > 0 && (
        <span className={plClass(short)}>
          They&apos;re worth {money(e.heldWorth)} now{e.unvalued ? ' (some have no value)' : ''}: {short >= 0 ? `${money(short)} above even` : `${money(-short)} short`}.
        </span>
      )}
    </p>
  );
}

/** Every card you still hold from a trade, in one list: what it needs to sell for, and what it's worth. */
function LeftToSell({ trades, onOpen }: { trades: TradeSummary[]; onOpen: (tradeId: number) => void }) {
  const rows = trades.flatMap((t) => t.leftToSell.map((r) => ({ t, r })));
  const need = trades.reduce((s, t) => s + Math.max(0, backToEven(t).need), 0);
  const worth = rows.reduce((s, x) => s + (x.r.value ?? 0), 0);
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-slate-500">Nothing left to sell from your trades.</p>;
  return (
    <div className="space-y-3">
      <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
        <b>{rows.length}</b> card(s) left from {trades.length} trade(s). To get every trade back to even you need <b className="text-amber-700">{money(need)}</b>; they&apos;re worth <b>{money(worth)}</b> now.
        Sell each above its <b>break-even</b> price to make money on that trade.
      </p>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {rows.map(({ t, r }) => {
          const diff = r.value !== null ? r.value - r.cost : null;
          return (
            <li key={r.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <Link href={`/inventory/${r.id}`} className="block truncate text-slate-900 hover:text-brand-700">#{r.id} {r.cardName}</Link>
                <button onClick={() => onOpen(t.id)} className="text-[11px] text-slate-500 hover:text-slate-700">
                  from trade #{t.id}{t.counterparty ? ` with ${t.counterparty}` : ''} · {t.date}
                </button>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p className="text-xs text-slate-600">break even <b className="text-slate-900">{money(r.cost)}</b></p>
                <p className={cn('text-xs', diff === null ? 'text-slate-500' : plClass(diff))}>
                  {r.value === null ? 'no value set' : `worth ${money(r.value)} (${diff! >= 0 ? '+' : '−'}${money(Math.abs(diff!))})`}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Won or lost at the moment of the trade: value of what you got vs value you gave up (+cash). */
function AtTrade({ t }: { t: TradeSummary }) {
  const cashNet = t.given.reduce((s, g) => s + g.cashPaid - g.cashReceived, 0);
  // tradeValue = sale price − cash received + cash paid, so this is what you gave up including cash.
  const gave = t.given.reduce((s, g) => s + g.tradeValue, 0);
  const got = t.received.reduce((s, r) => s + r.basis, 0);
  const edge = Math.round((got - gave) * 100) / 100;
  return (
    <p className="mt-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
      At the trade: gave <b className="text-slate-800">{money(gave)}</b>{cashNet ? ` (incl. ${money(Math.abs(cashNet))} cash ${cashNet > 0 ? 'added' : 'received'})` : ''} · got <b className="text-slate-800">{money(got)}</b> ·{' '}
      <b className={plClass(edge)}>{edge > 0 ? 'won' : edge < 0 ? 'lost' : 'even'} {money(Math.abs(edge))}</b>
    </p>
  );
}

function Kpi({ label, value, sub, cls }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-600">{label}</p>
      <p className={cn('mt-1 text-lg font-bold tabular-nums text-slate-900', cls)}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}
