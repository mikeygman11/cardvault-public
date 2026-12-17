'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight } from 'lucide-react';
import { CardThumb } from '@/components/ledger/CardPhotos';
import { money } from '@/components/ledger/format';
import { fetcher } from '@/lib/fetcher';
import type { TradeSummary } from '@/lib/ledger/tradeBook';

/** On a card's page: the other side of every trade it was part of, with pictures. */
export default function TradedFor({ gaveIn, gotIn, cardId }: { gaveIn: number | null; gotIn: number | null; cardId: number }) {
  if (gaveIn === null && gotIn === null) return null;
  return (
    <div className="space-y-3">
      {gotIn !== null && <Deal tradeId={gotIn} cardId={cardId} side="got" />}
      {gaveIn !== null && <Deal tradeId={gaveIn} cardId={cardId} side="gave" />}
    </div>
  );
}

function Deal({ tradeId, cardId, side }: { tradeId: number; cardId: number; side: 'gave' | 'got' }) {
  const { data } = useSWR<{ trade: TradeSummary }>(`/api/ledger/trades/${tradeId}`, fetcher);
  if (!data) return null;
  const t = data.trade;
  const gave = t.given.map((g) => ({ id: g.cardId, name: g.cardName, note: `cost ${money(g.cost)}` }));
  const got = t.received.map((r) => ({ id: r.id, name: r.cardName, note: r.status === 'HOLDING' ? `holding, ${r.value === null ? 'no value set' : `worth ${money(r.value)}`}` : r.rolledIntoTradeId ? `traded on in #${r.rolledIntoTradeId}` : `sold ${money(r.value)}` }));
  const paid = t.given.reduce((s, g) => s + g.cashPaid, 0);
  const back = t.given.reduce((s, g) => s + g.cashReceived, 0);
  return (
    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.05] p-4">
      <p className="mb-3 text-sm text-slate-800">
        {side === 'gave' ? 'You traded this card away' : 'You got this card in a trade'} on {t.date}{t.counterparty ? ` with ${t.counterparty}` : ''}.{' '}
        <Link href={`/trades?trade=${t.id}`} className="text-brand-700 hover:underline">Trade #{t.id}</Link>
      </p>
      <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
        <Side title="You gave" cards={gave} me={cardId} cash={paid} />
        <ArrowRight className="mx-auto rotate-90 text-amber-700 sm:rotate-0" size={20} />
        <Side title="You got" cards={got} me={cardId} cash={back} empty="Nothing linked yet. Open the trade to pick what you got." />
      </div>
    </div>
  );
}

function Side({ title, cards, me, cash, empty }: { title: string; cards: { id: number; name: string; note: string }[]; me: number; cash: number; empty?: string }) {
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-xs font-semibold text-slate-600">{title}</p>
      {cards.length === 0 && empty && <p className="text-xs text-slate-500">{empty}</p>}
      {cards.map((c) => (
        <div key={c.id} className="flex items-center gap-3">
          <CardThumb cardId={c.id} size="lg" empty link={c.id !== me} />
          <div className="min-w-0 text-sm">
            {c.id === me ? <p className="line-clamp-2 text-slate-600">This card</p> : <Link href={`/inventory/${c.id}`} className="line-clamp-2 text-slate-900 hover:text-brand-700">{c.name}</Link>}
            <p className="text-xs text-slate-500">{c.note}</p>
          </div>
        </div>
      ))}
      {cash > 0 && <p className="text-sm text-slate-700">+ {money(cash)} cash</p>}
    </div>
  );
}
