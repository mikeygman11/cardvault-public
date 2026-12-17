'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Search } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Modal from '@/components/ui/Modal';
import { api, fetcher } from '@/lib/fetcher';
import { textMatches } from '@/lib/ledger/search';
import type { TradeSummary } from '@/lib/ledger/tradeBook';

export interface TradeableCard { id: number; cardName: string; dateAcquired: string | null; status: string; disposedOn: string | null }

/** From cards to a trade: type who, what or when, and tap which side they go on. */
export default function AddToTrade({ cards, onClose, onDone }: { cards: TradeableCard[]; onClose: () => void; onDone: (tradeId: number) => void }) {
  const { data } = useSWR<{ trades: TradeSummary[] }>('/api/ledger/trades', fetcher);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ids = useMemo(() => new Set(cards.map((c) => c.id)), [cards]);
  const gone = cards.every((c) => c.status !== 'HOLDING');
  const day = (d: string | null) => (d ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) : NaN);

  const list = useMemo(() => {
    const dates = [day(cards[0]?.dateAcquired ?? null), day(cards[0]?.disposedOn ?? null)].filter((x) => !Number.isNaN(x));
    const away = (t: TradeSummary) => Math.min(...dates.map((d) => Math.abs(d - day(t.date))), Infinity);
    return (data?.trades ?? [])
      .filter((t) => !q.trim() || textMatches(q, `#${t.id} ${t.date} ${t.counterparty ?? ''} ${t.given.map((g) => g.cardName).join(' ')} ${t.received.map((r) => r.cardName).join(' ')}`))
      .sort((a, b) => away(a) - away(b) || Number(a.status !== 'unlinked') - Number(b.status !== 'unlinked'))
      .slice(0, 12);
  }, [data, q, cards]);

  async function run(fn: () => Promise<{ tradeId?: number } | unknown>, fallback: number) {
    setBusy(true);
    setErr(null);
    try {
      const r = (await fn()) as { tradeId?: number };
      onDone(r?.tradeId ?? fallback);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
      setBusy(false);
    }
  }
  const got = (t: TradeSummary) => run(() => api(`/api/ledger/trades/${t.id}/link`, 'POST', { cardIds: cards.map((c) => c.id) }), t.id);
  const gave = (tradeId?: number) => run(() => api('/api/ledger/trades', 'POST', { ...(tradeId ? { tradeId } : { date: cards[0].disposedOn?.slice(0, 10) }), given: cards.map((c) => c.id), received: [] }), tradeId ?? 0);

  return (
    <Modal isOpen onClose={onClose} title={cards.length === 1 ? 'Add this card to a trade' : `Add ${cards.length} cards to a trade`} size="lg">
      <div className="space-y-3 text-sm">
        <p className="line-clamp-2 text-slate-600">{cards.slice(0, 3).map((c) => `#${c.id} ${c.cardName}`).join(', ')}{cards.length > 3 ? ` and ${cards.length - 3} more` : ''}</p>
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Who you traded with, a card in the trade, or a date" aria-label="Find the trade" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-slate-900 placeholder-slate-400" />
        </div>
        {!data && <LoadingSpinner />}
        <ul className="max-h-[50vh] divide-y divide-slate-200 overflow-auto">
          {list.map((t) => {
            const here = t.given.some((g) => ids.has(g.cardId)) || t.received.some((r) => ids.has(r.id));
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-xs text-slate-500">#{t.id} · {t.date}{t.counterparty ? ` · ${t.counterparty}` : ''}</p>
                  <p className="line-clamp-2 text-slate-800">Gave {t.given.map((g) => g.cardName).join(', ') || 'nothing yet'}</p>
                  {t.received.length > 0 && <p className="line-clamp-2 text-slate-600">Got {t.received.map((r) => r.cardName).join(', ')}</p>}
                </div>
                {here ? <span className="text-xs text-slate-500">Already in it</span> : (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => got(t)}>I got {cards.length === 1 ? 'it' : 'them'}</Button>
                    {gone && <Button size="sm" variant="secondary" disabled={busy} onClick={() => gave(t.id)}>I gave {cards.length === 1 ? 'it' : 'them'}</Button>}
                  </div>
                )}
              </li>
            );
          })}
          {data && list.length === 0 && <li className="py-4 text-center text-slate-500">No trade matches.</li>}
        </ul>
        {gone && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <span className="text-slate-600">Not here? Start a trade with {cards.length === 1 ? 'this' : 'these'} as what you gave.</span>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => gave()}>New trade</Button>
          </div>
        )}
        {err && <p className="text-red-700">{err}</p>}
      </div>
    </Modal>
  );
}
