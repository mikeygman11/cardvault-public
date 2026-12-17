'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import useSWR from 'swr';
import { ArrowLeftRight, ChevronRight, DollarSign, FolderInput, Search } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import EditableCell from '@/components/ledger/EditableCell';
import { CardThumb } from '@/components/ledger/CardPhotos';
import DisposalBadge from '@/components/ledger/DisposalBadge';
import AddToTrade from '@/components/ledger/AddToTrade';
import QuickActions from '@/components/ledger/QuickActions';
import SheetSyncChip from '@/components/ledger/SheetSyncChip';
import { SellDialog } from '@/components/ledger/ActionDialogs';
import TradeBuilder from '@/components/ledger/TradeBuilder';
import { collectionLabel, money, num, plClass, toNumberOrNull, ymd } from '@/components/ledger/format';
import type { ApiCard, Collection } from '@/components/ledger/types';
import { api, fetcher } from '@/lib/fetcher';
import { textMatches } from '@/lib/ledger/search';
import { cn } from '@/lib/utils';

const PAGE = 100;

function matches(c: ApiCard, query: string) {
  const q = query.trim();
  return !q || String(c.id) === q.replace(/^#/, '') ||
    textMatches(q, [c.cardName, c.subject, c.condition, c.gradedCert].join(' '));
}

function InventoryPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<'ALL' | Collection>((params.get('collection') as Collection) || 'ALL');
  const [status, setStatus] = useState(params.get('status') ?? 'holding');
  const [q, setQ] = useState(params.get('q') ?? '');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [pairing, setPairing] = useState(false);
  const [paired, setPaired] = useState<number | null>(null);
  const [selling, setSelling] = useState<ApiCard | null>(null);
  const [trading, setTrading] = useState<ApiCard | null>(null);

  const key = `/api/ledger/cards?status=${status}`;
  const { data: cards, isLoading, mutate } = useSWR<ApiCard[]>(key, fetcher);

  const { data: history } = useSWR<ApiCard[]>(status === 'holding' && q.trim() ? '/api/ledger/cards?status=disposed' : null, fetcher);
  const previous = useMemo(() => status === 'holding' && q.trim()
    ? (history ?? []).filter(c => matches(c, q)) : [], [history, status, q]);
  const filtered = useMemo(() => (cards ?? []).filter(c =>
    (tab === 'ALL' || c.collection === tab) && matches(c, q)), [cards, tab, q]);

  const totals = useMemo(() => {
    let basis = 0, value = 0, unrealized = 0, unvalued = 0, proceeds = 0, realized = 0;
    for (const c of filtered) {
      const b = num(c.costBasis) ?? 0;
      const v = num(c.currentValue);
      basis += b;
      if (c.status !== 'HOLDING') {
        proceeds += num(c.disposal?.proceeds) ?? 0;
        realized += num(c.disposal?.realizedPl) ?? 0;
        continue;
      }
      if (v === null) unvalued += 1;
      else {
        value += v;
        unrealized += v - b;
      }
    }
    return { n: filtered.length, basis, value, unrealized, unvalued, proceeds, realized };
  }, [filtered]);

  const shown = filtered.slice(page * PAGE, (page + 1) * PAGE);
  const pages = Math.ceil(filtered.length / PAGE);

  const patch = async (id: number, body: Record<string, unknown>) => {
    await api(`/api/ledger/cards/${id}`, 'PATCH', body);
    await mutate();
  };
  const moneyPatch = (id: number, field: string) => (s: string) => patch(id, { [field]: toNumberOrNull(s) });

  const move = async (ids: number[], collection: Collection) => {
    await api('/api/ledger/cards/move', 'POST', { ids, collection });
    setSelected(new Set());
    await mutate();
  };

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-sm">
          {(['ALL', 'BUSINESS', 'PC'] as const).map((t) => (
            <button
              key={t}
              onClick={() => { setTab(t); setPage(0); }}
              className={cn('rounded-lg px-3 py-1.5 font-medium', tab === t ? 'bg-brand-600 text-white' : 'text-slate-600 hover:text-slate-800')}
            >
              {t === 'ALL' ? 'All' : collectionLabel(t)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SheetSyncChip onSynced={() => mutate()} />
          <QuickActions onDone={() => mutate()} defaultCollection={tab === 'PC' ? 'PC' : 'BUSINESS'} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Kpi label="Cards" value={totals.n.toLocaleString()} />
        <Kpi label="Cost basis" value={money(totals.basis)} />
        {status !== 'disposed' && <>
          <Kpi label="Holdings value" value={money(totals.value)} sub={totals.unvalued ? `${totals.unvalued} without a value` : undefined} />
          <Kpi label="Unrealized" value={money(totals.unrealized, { sign: true })} className={plClass(totals.unrealized)} />
        </>}
        {status !== 'holding' && <>
          <Kpi label="Sales & trade value" value={money(totals.proceeds)} />
          <Kpi label="Realized" value={money(totals.realized, { sign: true })} className={plClass(totals.realized)} />
        </>}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(0); }}
            placeholder="Search card, player, cert # or card #"
            className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(0); setSelected(new Set()); }}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
        >
          <option value="holding">In inventory</option>
          <option value="disposed">Sold & traded</option>
          <option value="all">Everything</option>
        </select>
      </div>

      {previous.length > 0 && (
        <section className="rounded-xl border border-brand-200 bg-white p-3 text-sm">
          <button className="font-semibold text-brand-700" onClick={() => {
            setTab('ALL'); setStatus('disposed'); setPage(0); setSelected(new Set());
          }}>View all sold &amp; traded matches across both collections ({previous.length}) →</button>
          {previous.slice(0, 3).map(c => (
            <Link key={c.id} href={`/inventory/${c.id}`} className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 pt-2">
              <span>#{c.id} · {collectionLabel(c.collection)} · {c.cardName}</span>
              <DisposalBadge card={c} />
            </Link>
          ))}
        </section>
      )}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm">
          <span className="text-amber-800">{selected.size} selected</span>
          <Button size="sm" onClick={() => setPairing(true)}>Add to a trade</Button>
          <Button size="sm" variant="secondary" onClick={() => move(Array.from(selected), 'PC')}>Move to PC</Button>
          <Button size="sm" variant="secondary" onClick={() => move(Array.from(selected), 'BUSINESS')}>Move to Business</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}

      {paired !== null && <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">Added. <Link href={`/trades?trade=${paired}`} className="font-semibold underline">Open trade #{paired}</Link></p>}
      {pairing && (
        <AddToTrade
          cards={(cards ?? []).filter((c) => selected.has(c.id)).map((c) => ({ id: c.id, cardName: c.cardName, dateAcquired: c.dateAcquired, status: c.status, disposedOn: c.disposal?.date ?? null }))}
          onClose={() => setPairing(false)}
          onDone={(id) => { setPairing(false); setPaired(id); setSelected(new Set()); void mutate(); }}
        />
      )}

      {isLoading ? (
        <LoadingSpinner />
      ) : filtered.length === 0 ? (
        <p className="py-12 text-center text-slate-500">
          {previous.length ? 'No matching cards still held in this view.' : 'No cards match these filters.'}
        </p>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-white text-left text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="w-8 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={shown.length > 0 && shown.every((c) => selected.has(c.id))}
                      onChange={(e) => setSelected(e.target.checked ? new Set([...Array.from(selected), ...shown.map((c) => c.id)]) : new Set())}
                    />
                  </th>
                  <th className="px-2 py-2">#</th>
                  <th className="px-2 py-2">Card</th>
                  <th className="px-2 py-2">Acquired</th>
                  <th className="px-2 py-2 text-right">Qty</th>
                  <th className="px-2 py-2 text-right">Cost</th>
                  <th className="px-2 py-2 text-right">Value</th>
                  <th className="px-2 py-2 text-right">Gain</th>
                  <th className="px-2 py-2">Location / notes</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {shown.map((c) => {
                  const b = num(c.costBasis) ?? 0;
                  const held = c.status === 'HOLDING';
                  const v = num(held ? c.currentValue : c.disposal?.proceeds);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50 align-top">
                      <td className="px-3 py-2"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} /></td>
                      <td className="px-2 py-2 text-slate-500 tabular-nums">{c.id}</td>
                      <td className="px-2 py-2 max-w-md">
                        <div className="flex gap-3">
                        <CardThumb cardId={c.id} />
                        <div className="min-w-0">
                        <Link href={`/inventory/${c.id}`} className="text-slate-900 hover:text-brand-700">{c.cardName}</Link>
                        <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px]">
                          <span className={cn('rounded px-1.5 py-px', c.collection === 'PC' ? 'bg-violet-500/15 text-violet-700' : 'bg-sky-500/15 text-sky-700')}>{collectionLabel(c.collection)}</span>
                          {c.acquisitionType === 'TRADE_IN' && <span className="rounded bg-slate-100 px-1.5 py-px text-slate-700">trade-in</span>}
                          <DisposalBadge card={c} />
                          {c.show && <span className="text-slate-500">{c.show.name}</span>}
                        </div>
                        </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-slate-600 tabular-nums whitespace-nowrap">{ymd(c.dateAcquired)}</td>
                      <td className="px-2 py-2 w-14 text-right tabular-nums">
                        <EditableCell value={String(c.quantity)} type="number" className="text-right" onSave={(s) => patch(c.id, { quantity: Number(s) })} />
                      </td>
                      <td className="px-2 py-2 w-24 text-right tabular-nums">
                        <EditableCell value={String(b)} display={money(b)} type="number" className="text-right" onSave={moneyPatch(c.id, 'costBasis')} />
                      </td>
                      <td className="px-2 py-2 w-24 text-right tabular-nums">
                        {held ? <EditableCell value={v === null ? '' : String(v)} display={money(v)} type="number" className="text-right" onSave={moneyPatch(c.id, 'currentValue')} /> : money(v)}
                      </td>
                      <td className={cn('px-2 py-2 text-right tabular-nums', plClass(v === null ? 0 : v - b))}>{v === null ? '—' : money(v - b, { sign: true })}</td>
                      <td className="px-2 py-2 min-w-[10rem] text-slate-600">
                        <EditableCell value={c.location ?? ''} placeholder="location" onSave={(s) => patch(c.id, { location: s || null })} />
                        <EditableCell value={c.notes ?? ''} placeholder="notes" className="text-xs" onSave={(s) => patch(c.id, { notes: s || null })} />
                      </td>
                      <td className="px-2 py-2">
                        {held && (
                          <div className="flex justify-end gap-1">
                            <IconBtn title="Sell" onClick={() => setSelling(c)}><DollarSign size={15} /></IconBtn>
                            <IconBtn title="Trade" onClick={() => setTrading(c)}><ArrowLeftRight size={15} /></IconBtn>
                            <IconBtn title={`Move to ${c.collection === 'PC' ? 'Business' : 'PC'}`} onClick={() => move([c.id], c.collection === 'PC' ? 'BUSINESS' : 'PC')}><FolderInput size={15} /></IconBtn>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Phone list */}
          <div className="md:hidden space-y-2">
            {shown.map((c) => {
              const b = num(c.costBasis) ?? 0;
              const v = num(c.currentValue);
              return (
                <button key={c.id} onClick={() => router.push(`/inventory/${c.id}`)} className="w-full text-left rounded-xl border border-slate-200 bg-white p-3 active:bg-slate-100">
                  <div className="flex items-start justify-between gap-2">
                    <CardThumb cardId={c.id} link={false} />
                    <p className="flex-1 text-sm text-slate-900 leading-snug">
                      <span className="text-slate-500">#{c.id} </span>{c.cardName}
                    </p>
                    <ChevronRight size={16} className="mt-0.5 shrink-0 text-slate-400" />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className={cn('rounded px-1.5 py-px', c.collection === 'PC' ? 'bg-violet-500/15 text-violet-700' : 'bg-sky-500/15 text-sky-700')}>{collectionLabel(c.collection)}</span>
                    <DisposalBadge card={c} />
                    {c.disposal ? <span className={plClass(c.disposal.realizedPl)}>Realized {money(c.disposal.realizedPl, { sign: true })}</span> : <span className="text-slate-600">
                      cost {money(b)} · value {money(v)}{' '}
                      {v !== null && <span className={plClass(v - b)}>({money(v - b, { sign: true })})</span>}
                    </span>}
                  </div>
                </button>
              );
            })}
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm text-slate-600">
              <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
              <span>Page {page + 1} of {pages}</span>
              <Button size="sm" variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </>
      )}

      <SellDialog key={`sell-${selling?.id}`} open={!!selling} card={selling} onClose={() => setSelling(null)} onDone={() => mutate()} />
      {trading && (
        <TradeBuilder key={`trade-${trading.id}`} initialGiven={trading} onClose={() => setTrading(null)} onSaved={(id) => { setTrading(null); mutate(); router.push(`/trades?trade=${id}`); }} />
      )}
    </div>
  );
}

function Kpi({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-600">{label}</p>
      <p className={cn('mt-1 text-lg font-bold tabular-nums text-slate-900', className)}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

function IconBtn({ children, title, onClick }: { children: React.ReactNode; title: string; onClick: () => void }) {
  return (
    <button title={title} onClick={onClick} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
      {children}
    </button>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <InventoryPage />
    </Suspense>
  );
}
