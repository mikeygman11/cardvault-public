'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { CardThumb } from '@/components/ledger/CardPhotos';
import { money } from '@/components/ledger/format';
import { api, fetcher } from '@/lib/fetcher';
import type { TradeFlag } from '@/lib/ledger/tradeFlags';

interface Data { flags: TradeFlag[]; counts: { sales: number; trades: number; confirmedCash: number }; hasLots: boolean }

export default function ReviewPage() {
  const { data, error, mutate } = useSWR<Data>('/api/ledger/trade-flags', fetcher);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; tradeId: number | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function answer(f: TradeFlag, was: 'trade' | 'cash') {
    setBusy(f.disposalId);
    setErr(null);
    try {
      const { tradeId } = await api<{ tradeId: number | null }>('/api/ledger/trade-flags', 'POST', { disposalId: f.disposalId, was });
      setMsg(was === 'trade' ? { text: `Marked #${f.cardId} as a trade. It no longer counts toward sales tax.`, tradeId } : { text: `Got it, #${f.cardId} was a cash sale.`, tradeId: null });
      await mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  if (error) return <p className="text-red-700">{error.message}</p>;
  if (!data) return <LoadingSpinner fullPage />;
  return (
    <div className="max-w-3xl space-y-4">
      <Link href="/trades" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"><ArrowLeft size={14} /> Trades</Link>
      <p className="text-sm leading-relaxed text-slate-700">
        Card Ladder logs trades and cash sales the same way. These {data.flags.length} cash sales look like they were trades. Your call on each: marking one a trade takes it out of sales tax, and you can undo it from Activity.
        You have {data.counts.trades} trades and {data.counts.sales.toLocaleString()} cash sales on record.
        {!data.hasLots && <> Upload your Lots sheet on <Link href="/net-cost" className="text-brand-700 hover:underline">Net cost &amp; lots</Link> to catch more.</>}
      </p>
      {msg && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">
          {msg.text} {msg.tradeId && <Link href={`/trades?trade=${msg.tradeId}`} className="font-semibold underline">Pick what you got for it</Link>}
        </p>
      )}
      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}
      {data.flags.length === 0 && <p className="py-10 text-center text-slate-500">Nothing left to check.</p>}
      <ul className="space-y-3">
        {data.flags.map((f) => (
          <li key={f.disposalId} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex gap-3">
              <CardThumb cardId={f.cardId} />
              <div className="min-w-0 flex-1">
                <Link href={`/inventory/${f.cardId}`} className="text-sm font-medium text-slate-900 hover:text-brand-700">#{f.cardId} {f.cardName}</Link>
                <p className="text-xs text-slate-600">{money(f.proceeds)} on {f.date}{f.confidence === 'strong' ? ' · strong match' : ''}</p>
                <ul className="mt-2 space-y-1 text-sm text-slate-700">{f.reasons.map((r) => <li key={r}>{r}.</li>)}</ul>
                {f.received.length > 0 && (
                  <p className="mt-2 text-xs text-slate-500">
                    Picked up that day: {f.received.slice(0, 4).map((r, i) => <span key={r.id}>{i > 0 && ', '}<Link href={`/inventory/${r.id}`} className="text-slate-700 hover:text-brand-700">#{r.id} {r.cardName.slice(0, 48)}</Link> ({money(r.costBasis)})</span>)}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => answer(f, 'cash')}>Cash sale</Button>
              <Button size="sm" loading={busy === f.disposalId} disabled={busy !== null} onClick={() => answer(f, 'trade')}>It was a trade</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
