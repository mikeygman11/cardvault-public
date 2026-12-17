'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Plus, Search } from 'lucide-react';
import { money, num } from '@/components/ledger/format';
import type { ApiCard } from '@/components/ledger/types';
import { api, fetcher } from '@/lib/fetcher';
import type { PairOption, TradeSummary } from '@/lib/ledger/tradeBook';
import { cn } from '@/lib/utils';

const dayNo = (d: string | null) => (d ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000 : 0);

/**
 * Put cards into a trade without leaving the list: tap a same-day card, or
 * type any part of a name ("wemby purple", "#123", "$350") and tap it.
 */
export default function PairBox({ trade, options, onChanged }: { trade: TradeSummary; options: PairOption[]; onChanged: () => Promise<unknown> | void }) {
  const [side, setSide] = useState<'got' | 'gave'>('got');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);

  const ready = debounced.length >= 2 || /^\d+$/.test(debounced);
  const { data, isLoading } = useSWR<ApiCard[]>(ready ? `/api/ledger/cards?status=${side === 'got' ? 'all' : 'disposed'}&q=${encodeURIComponent(debounced)}` : null, fetcher);
  const inTrade = new Set([...trade.given.map((g) => g.cardId), ...trade.received.map((r) => r.id)]);
  // Cards dated closest to the trade first; ones already in another trade last.
  const when = (c: ApiCard) => (side === 'got' ? c.dateAcquired : c.disposal?.date ?? null);
  const other = (c: ApiCard) => (side === 'got' ? c.receivedInTradeId : c.disposal?.tradeId) ?? null;
  const results = (data ?? []).filter((c) => !inTrade.has(c.id))
    .sort((a, b) => Number(other(a) !== null) - Number(other(b) !== null) || Math.abs(dayNo(when(a)) - dayNo(trade.date)) - Math.abs(dayNo(when(b)) - dayNo(trade.date)))
    .slice(0, 8);

  async function add(cardId: number) {
    setBusy(cardId);
    setErr(null);
    try {
      if (side === 'got') await api(`/api/ledger/trades/${trade.id}/link`, 'POST', { cardIds: [cardId] });
      else await api('/api/ledger/trades', 'POST', { tradeId: trade.id, given: [cardId], received: [] });
      setQ('');
      setDebounced('');
      await onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-3 rounded-xl bg-slate-50 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="inline-flex shrink-0 rounded-lg border border-slate-200 p-0.5 text-sm" role="group" aria-label="Which side">
          {(['got', 'gave'] as const).map((s) => (
            <button key={s} onClick={() => setSide(s)} aria-pressed={side === s} className={cn('flex-1 whitespace-nowrap rounded-md px-3 py-1.5 font-medium', side === s ? 'bg-brand-600 text-white' : 'text-slate-600')}>
              I {s}
            </button>
          ))}
        </div>
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={q} onChange={(e) => setQ(e.target.value)} aria-label={`Find a card you ${side}`} placeholder={`Type a card you ${side}…`}
            onKeyDown={(e) => { if (e.key === 'Enter' && results[0] && q.trim() === debounced) void add(results[0].id); if (e.key === 'Escape') setQ(''); }}
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder-slate-400"
          />
        </div>
      </div>

      {ready ? (
        <ul className="mt-2 divide-y divide-slate-200">
          {isLoading && <li className="py-2 text-xs text-slate-500">Searching…</li>}
          {!isLoading && results.length === 0 && (
            <li className="py-2 text-xs text-slate-500">{side === 'got' ? 'No card matches.' : 'No sold or traded card matches. If you still have it, use Edit / add cards.'}</li>
          )}
          {results.map((c) => (
            <li key={c.id}>
              <button disabled={busy !== null} onClick={() => add(c.id)} className="flex w-full items-center gap-2 py-2 text-left disabled:opacity-50">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-sm text-slate-900">#{c.id} {c.cardName}</span>
                  <span className="text-xs text-slate-500">
                    {when(c)?.slice(0, 10) ?? 'no date'} · {side === 'got' ? `cost ${money(num(c.costBasis))}` : `went for ${money(num(c.disposal?.proceeds ?? null))}`}
                    {other(c) !== null && <span className="text-amber-700"> · {side === 'got' ? `moves it from trade #${other(c)}` : `combines trade #${other(c)} into this one`}</span>}
                  </span>
                </span>
                <Plus size={18} className="shrink-0 text-brand-700" />
              </button>
            </li>
          ))}
        </ul>
      ) : side === 'got' && options.length > 0 && (
        <div className="mt-2">
          <p className="text-xs text-slate-500">Picked up that day, closest in value first. Tap what you got.</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {options.map((o) => (
              <button key={o.id} disabled={busy !== null} onClick={() => add(o.id)} title={o.cardName}
                className={cn('inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs disabled:opacity-50', o.exact ? 'border-amber-400/70 text-amber-800' : 'border-slate-200 text-slate-700 hover:border-slate-400')}>
                <span className="truncate">{o.cardName}</span><span className="shrink-0 tabular-nums text-slate-600">{money(o.costBasis)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </div>
  );
}
