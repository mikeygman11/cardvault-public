'use client';

import { useState } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { api } from '@/lib/fetcher';
import type { RemoveTradeInput } from '@/lib/ledger/schemas';
import type { TradeSummary } from '@/lib/ledger/tradeBook';
import { tradeRevision } from '@/lib/ledger/tradeRemoval';
import { money } from './format';

export default function RemoveTrade({ trade, close, done }: {
  trade: TradeSummary; close: () => void; done: (deleted: boolean) => void;
}) {
  const [target, setTarget] = useState<RemoveTradeInput['target'] | null>(null);
  const [remove, setRemove] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const whole = target === 'trade';
  const outgoing = trade.given.filter(g => !target || target === 'trade' || (target.side === 'given' && target.cardId === g.cardId));
  const incoming = trade.received.filter(r => !target || target === 'trade' || (target.side === 'received' && target.cardId === r.id));
  const paid = outgoing.reduce((s, g) => s + g.cashPaid, 0);
  const got = outgoing.reduce((s, g) => s + g.cashReceived, 0);

  async function confirm() {
    if (!target || busy) return;
    setBusy(true);
    try {
      const input: RemoveTradeInput = { target, deleteReceived: remove, revision: tradeRevision(trade) };
      await api(`/api/ledger/trades/${trade.id}`, 'DELETE', input);
      done(whole);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update this trade.');
      setBusy(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} title={whole ? `Delete trade #${trade.id}?` : target ? 'Remove this card?' : `Trade #${trade.id}`}>
      <div className="space-y-4 text-sm text-slate-700">
        {!!outgoing.length && <section>
          <h3 className="font-semibold text-slate-900">{target ? 'Return to inventory' : 'Going out'}</h3>
          {outgoing.map(g => <div key={g.cardId} className="flex items-center justify-between gap-3 border-b py-2">
            <span>#{g.cardId} {g.cardName}</span>
            {!target && <Button size="sm" variant="secondary" onClick={() => setTarget(trade.given.length === 1 ? 'trade' : { side: 'given', cardId: g.cardId })}>Remove</Button>}
          </div>)}
          {target && (paid > 0 || got > 0) && <p className="mt-2 text-amber-800">
            {whole ? 'Reverse' : 'Keep on the remaining trade'} {[paid && money(paid) + ' paid', got && money(got) + ' received'].filter(Boolean).join(' and ')}.
          </p>}
        </section>}
        {!!incoming.length && <section>
          <h3 className="font-semibold text-slate-900">{target ? 'Unlink received cards' : 'Coming in'}</h3>
          {target && <p className="mt-1">Unchecked cards stay in your records at their recorded cost.</p>}
          {incoming.map(r => <div key={r.id} className="flex items-center justify-between gap-3 border-b py-2">
            <div>#{r.id} {r.cardName}
              {target && (r.status === 'HOLDING' ?
                <label className="mt-1 flex cursor-pointer items-center gap-2 py-1 text-red-700">
                  <input className="h-4 w-4" type="checkbox" disabled={busy} checked={remove.includes(r.id)}
                    onChange={e => setRemove(e.target.checked ? [...remove, r.id] : remove.filter(id => id !== r.id))} />
                  Also delete #{r.id} from inventory
                </label> : <p className="text-xs">Keeping this card and its later {r.status === 'SOLD' ? 'sale' : 'trade'}.</p>)}
            </div>
            {!target && <Button size="sm" variant="secondary" onClick={() => setTarget(!trade.given.length && trade.received.length === 1 ? 'trade' : { side: 'received', cardId: r.id })}>Remove</Button>}
          </div>)}
        </section>}
        {!target ? <Button variant="danger" onClick={() => setTarget('trade')}>Delete entire trade</Button> : <>
          <p>{whole ? 'This removes the trade from CardVault.' : 'Review the remaining trade values after removing this card.'} Undo in Activity.</p>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={busy} variant="secondary" onClick={() => { setTarget(null); setRemove([]); setError(''); }}>Back</Button>
            <Button loading={busy} variant="danger" onClick={confirm}>{whole ? 'Delete trade' : 'Remove card'}{remove.length > 0 && ` and delete ${remove.length} from inventory`}</Button>
          </div>
        </>}
      </div>
    </Modal>
  );
}
