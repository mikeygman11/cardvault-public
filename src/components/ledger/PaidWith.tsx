'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { paidHow, paidHowPatch, type PaidHow } from '@/lib/ledger/rules';
import { cn } from '@/lib/utils';
import { money, num, toNumberOrNull } from './format';
import type { ApiDisposal } from './types';

const OPTIONS: [PaidHow, string][] = [['CASH', 'Cash'], ['TRADE', 'Trade'], ['BOTH', 'Cash + trade']];
const ON: Record<PaidHow, string> = {
  CASH: 'bg-emerald-500/20 text-emerald-800',
  TRADE: 'bg-sky-500/20 text-sky-800',
  BOTH: 'bg-amber-500/20 text-amber-800',
};

export function PaidSwitch({ value, onChange, disabled }: { value: PaidHow; onChange: (v: PaidHow) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="How you were paid" className="flex w-full rounded-lg border border-slate-200 bg-white p-0.5 md:w-fit">
      {OPTIONS.map(([v, label]) => (
        <button key={v} type="button" disabled={disabled} aria-pressed={value === v} onClick={() => onChange(v)}
          className={cn('flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm font-medium disabled:opacity-60 md:py-1 md:text-xs', value === v ? ON[v] : 'text-slate-600 hover:text-slate-800')}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** One tap to say how a card was paid for. "Cash + trade" asks for the cash part. */
export default function PaidWith({ sale, onSave }: { sale: ApiDisposal; onSave: (patch: Record<string, unknown>) => Promise<unknown> }) {
  const total = num(sale.proceeds) ?? 0;
  const cash = num(sale.cashReceived);
  const now = paidHow({ type: sale.type, cashReceived: cash });
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const typed = (() => { try { return toNumberOrNull(text); } catch { return null; } })();

  async function save(how: PaidHow, part?: number | null) {
    setBusy(true);
    setErr(null);
    try {
      await onSave({ ...paidHowPatch(total, how, part) });
      setAsking(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }
  const pick = (how: PaidHow) => {
    setErr(null);
    if (how === 'BOTH') { setText(cash ? String(cash) : ''); setAsking(true); }
    else { setAsking(false); if (how !== now) void save(how); }
  };

  return (
    <div className="space-y-1.5">
      <PaidSwitch value={asking ? 'BOTH' : now} disabled={busy} onChange={pick} />
      {asking ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void save('BOTH', typed); }} className="flex items-center gap-2">
          <input autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} aria-label="Cash part" placeholder="Cash part"
            className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 placeholder-slate-400" />
          <span className="min-w-0 flex-1 text-xs text-slate-600">{typed && typed > 0 && typed < total ? `+ ${money(total - typed)} in cards` : `of ${money(total)}`}</span>
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-60">Save</button>
        </form>
      ) : now !== 'CASH' && (
        <p className="text-xs text-slate-600">
          {now === 'BOTH' && <>{money(cash)} cash + {money(total - (cash ?? 0))} in cards · </>}
          {sale.tradeId != null && <Link href={`/trades?trade=${sale.tradeId}`} className="text-sky-700 hover:text-sky-800">What you got</Link>}
        </p>
      )}
      {err && <p role="alert" className="text-xs text-red-700">{err}</p>}
    </div>
  );
}
