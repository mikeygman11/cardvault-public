'use client';

import { FormEvent, ReactNode, useMemo, useState } from 'react';
import useSWR from 'swr';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { api, fetcher } from '@/lib/fetcher';
import { inferTaxRemitter, PLATFORM_DISPLAY_NAMES } from '@/lib/ledger/constants';
import { allocateLot, paidHowPatch, type PaidHow } from '@/lib/ledger/rules';
import { round2 } from '@/lib/ledger/types';
import { cn } from '@/lib/utils';
import { PaidSwitch } from './PaidWith';
import { money, num, plClass, todayLocal, toNumberOrNull } from './format';
import type { ApiCard, ApiShow } from './types';

// ── shared bits ───────────────────────────────────────────────────────────

type Values = Record<string, string>;

function useForm(initial: Values) {
  const [v, setV] = useState<Values>(initial);
  const bind = (k: string) => ({ value: v[k] ?? '', onChange: (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value })) });
  return { v, setV, bind };
}

const inputCls =
  'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500';

function F({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-xs font-medium text-slate-600">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

const MoneyInput = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input inputMode="decimal" placeholder="0.00" className={inputCls} {...p} />;
const TextInput = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input className={inputCls} {...p} />;

function VenueInput(p: React.InputHTMLAttributes<HTMLInputElement>) {
  const { data: shows } = useSWR<ApiShow[]>('/api/ledger/shows', fetcher);
  return (
    <>
      <input list="venue-options" className={inputCls} placeholder="Show name, eBay, local…" {...p} />
      <datalist id="venue-options">
        {(shows ?? []).map((s) => <option key={s.id} value={s.name} />)}
        {Object.values(PLATFORM_DISPLAY_NAMES).map((n) => <option key={n} value={n} />)}
        <option value="Local" />
      </datalist>
    </>
  );
}

const PAYMENT_METHODS = ['Cash', 'Zelle', 'Venmo', 'PayPal', 'Apple Pay', 'Card'];
function PaymentInput(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <>
      <input list="payment-options" className={inputCls} placeholder="Cash, Zelle, Venmo…" {...p} />
      <datalist id="payment-options">{PAYMENT_METHODS.map((m) => <option key={m} value={m} />)}</datalist>
    </>
  );
}

function CollectionToggle({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
      {(['BUSINESS', 'PC'] as const).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          className={cn('rounded-md py-1.5 font-medium', value === c ? 'bg-brand-600 text-white' : 'text-slate-600')}
        >
          {c === 'PC' ? 'PC (keep)' : 'Business'}
        </button>
      ))}
    </div>
  );
}

function Shell({
  open, onClose, title, onSubmit, submitLabel, error, saving, children, size = 'lg',
}: {
  open: boolean; onClose: () => void; title: string; onSubmit: () => Promise<void>; submitLabel: string;
  error: string | null; saving: boolean; children: ReactNode; size?: 'md' | 'lg' | 'xl';
}) {
  return (
    <Modal isOpen={open} onClose={onClose} title={title} size={size}>
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
        className="space-y-4"
      >
        {children}
        {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

function useSubmit(onClose: () => void, onDone?: (result: unknown) => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setSaving(true);
    setError(null);
    try {
      const r = await fn();
      onDone?.(r);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, run, setError };
}

const req = (v: string, what: string) => {
  const n = toNumberOrNull(v);
  if (n === null) throw new Error(`${what} is required`);
  return n;
};
const opt = (v: string) => (v.trim() === '' ? undefined : v.trim());

interface DialogProps {
  open: boolean;
  onClose: () => void;
  onDone?: (result: unknown) => void;
}

// ── Buy ───────────────────────────────────────────────────────────────────

export function BuyDialog({ open, onClose, onDone, defaultCollection = 'BUSINESS' }: DialogProps & { defaultCollection?: string }) {
  const f = useForm({ collection: defaultCollection, quantity: '1', date: todayLocal() });
  const s = useSubmit(onClose, onDone);
  return (
    <Shell
      open={open} onClose={onClose} title="Log a purchase" submitLabel="Add card" saving={s.saving} error={s.error}
      onSubmit={() => s.run(() => api('/api/ledger/cards', 'POST', {
        cardName: f.v.cardName, price: req(f.v.price ?? '', 'Price'), quantity: Number(f.v.quantity) || 1,
        date: opt(f.v.date ?? ''), source: opt(f.v.source ?? ''), paymentMethod: opt(f.v.paymentMethod ?? ''),
        collection: f.v.collection, currentValue: toNumberOrNull(f.v.currentValue ?? ''), condition: opt(f.v.condition ?? ''),
        gradedCert: opt(f.v.gradedCert ?? ''), subject: opt(f.v.subject ?? ''), category: opt(f.v.category ?? ''), notes: opt(f.v.notes ?? ''),
      }))}
    >
      <F label="Card *"><TextInput required autoFocus placeholder="2024 Topps Chrome Juan Soto Gold /50 PSA 9" {...f.bind('cardName')} /></F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Total paid *"><MoneyInput required {...f.bind('price')} /></F>
        <F label="Quantity"><TextInput inputMode="numeric" {...f.bind('quantity')} /></F>
        <F label="Date"><TextInput type="date" {...f.bind('date')} /></F>
        <F label="Bought at" hint="A show name links it to that show"><VenueInput {...f.bind('source')} /></F>
        <F label="Paid with"><PaymentInput {...f.bind('paymentMethod')} /></F>
        <F label="Current value"><MoneyInput placeholder="optional" {...f.bind('currentValue')} /></F>
        <F label="Player"><TextInput {...f.bind('subject')} /></F>
        <F label="Grade / condition"><TextInput placeholder="PSA 10, Raw…" {...f.bind('condition')} /></F>
        <F label="Cert #"><TextInput {...f.bind('gradedCert')} /></F>
        <F label="Category"><TextInput placeholder="Baseball" {...f.bind('category')} /></F>
      </div>
      <F label="Collection"><CollectionToggle value={f.v.collection} onChange={(c) => f.setV((x) => ({ ...x, collection: c }))} /></F>
      <F label="Notes"><TextInput {...f.bind('notes')} /></F>
    </Shell>
  );
}

// ── Buy lot ───────────────────────────────────────────────────────────────

function parseLines(text: string) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [name, qty, weight] = l.split('|').map((x) => x.trim());
      return { name, quantity: Math.max(1, parseInt(qty ?? '1', 10) || 1), weight: weight ? Number(weight) : undefined };
    });
}

export function BuyLotDialog({ open, onClose, onDone }: DialogProps) {
  const f = useForm({ collection: 'BUSINESS', allocation: 'EVEN', date: todayLocal(), lines: '' });
  const s = useSubmit(onClose, onDone);
  const lines = useMemo(() => parseLines(f.v.lines ?? ''), [f.v.lines]);
  const total = toNumberOrNullSafe(f.v.total ?? '');
  const preview = useMemo(() => {
    try {
      return total !== null && lines.length ? allocateLot(total, lines, f.v.allocation as 'EVEN' | 'WEIGHTED') : null;
    } catch {
      return null;
    }
  }, [total, lines, f.v.allocation]);

  return (
    <Shell
      open={open} onClose={onClose} title="Log a mixed lot" submitLabel={`Add ${lines.length || ''} cards`} saving={s.saving} error={s.error} size="xl"
      onSubmit={() => s.run(() => api('/api/ledger/cards/lot', 'POST', {
        total: req(f.v.total ?? '', 'Total price'), allocation: f.v.allocation, lines, date: opt(f.v.date ?? ''),
        source: opt(f.v.source ?? ''), paymentMethod: opt(f.v.paymentMethod ?? ''), collection: f.v.collection, notes: opt(f.v.notes ?? ''),
      }))}
    >
      <div className="grid grid-cols-2 gap-3">
        <F label="Total paid for the lot *"><MoneyInput required autoFocus {...f.bind('total')} /></F>
        <F label="Split cost">
          <select className={inputCls} {...f.bind('allocation')}>
            <option value="EVEN">Evenly by quantity</option>
            <option value="WEIGHTED">Weighted by value</option>
          </select>
        </F>
      </div>
      <F label="Cards, one per line *" hint={f.v.allocation === 'WEIGHTED' ? 'Card name | qty | weight — a weight of 3 gets 3× the share of a weight of 1' : 'Card name | qty'}>
        <textarea rows={6} className={cn(inputCls, 'font-mono')} placeholder={'2024 Bowman Chrome Caminero Auto | 1 | 5\n2023 Topps Base Rookies | 10 | 1'} {...f.bind('lines')} />
      </F>
      {preview && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
          {lines.map((l, i) => (
            <div key={i} className="flex justify-between gap-3"><span className="truncate">{l.name} ×{l.quantity}</span><span>{money(preview[i])}</span></div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <F label="Date"><TextInput type="date" {...f.bind('date')} /></F>
        <F label="Bought at"><VenueInput {...f.bind('source')} /></F>
        <F label="Paid with"><PaymentInput {...f.bind('paymentMethod')} /></F>
        <F label="Collection"><CollectionToggle value={f.v.collection} onChange={(c) => f.setV((x) => ({ ...x, collection: c }))} /></F>
      </div>
      <F label="Notes"><TextInput {...f.bind('notes')} /></F>
    </Shell>
  );
}

function toNumberOrNullSafe(s: string) {
  try {
    return toNumberOrNull(s);
  } catch {
    return null;
  }
}

// ── Sell ──────────────────────────────────────────────────────────────────

export function SellDialog({ open, onClose, onDone, card }: DialogProps & { card: ApiCard | null }) {
  const f = useForm({ date: todayLocal(), remitter: 'auto' });
  const [how, setHow] = useState<PaidHow>('CASH');
  const [got, setGot] = useState([{ name: '', value: '' }]);
  const s = useSubmit(onClose, onDone);
  if (!card) return null;
  const price = toNumberOrNullSafe(f.v.price ?? '');
  const basis = num(card.costBasis) ?? 0;
  const guessed = inferTaxRemitter(f.v.venue);
  const cash = how === 'BOTH' ? toNumberOrNullSafe(f.v.cash ?? '') : null;
  const inCards = price === null ? null : round2(price - (cash ?? 0));
  const named = got.filter((g) => g.name.trim());
  // A card left without a value takes what's left of the cards part.
  const left = round2((inCards ?? 0) - named.reduce((t, g) => t + (toNumberOrNullSafe(g.value) ?? 0), 0));
  const blanks = named.filter((g) => !g.value.trim()).length;

  const save = () => {
    const total = req(f.v.price ?? '', 'What it went for');
    if (how === 'CASH') {
      return api(`/api/ledger/cards/${card.id}/sell`, 'POST', {
        price: total, date: opt(f.v.date ?? ''), venue: opt(f.v.venue ?? ''), buyer: opt(f.v.buyer ?? ''),
        paymentMethod: opt(f.v.paymentMethod ?? ''), salesTax: toNumberOrNull(f.v.salesTax ?? ''),
        taxRemittedBy: f.v.remitter === 'auto' ? undefined : f.v.remitter, notes: opt(f.v.notes ?? ''),
      });
    }
    const paid = paidHowPatch(total, how, toNumberOrNull(f.v.cash ?? ''));
    const shares = blanks ? allocateLot(Math.max(0, left), Array.from({ length: blanks }, () => ({ name: '', quantity: 1 })), 'EVEN') : [];
    return api('/api/ledger/trades', 'POST', {
      given: [card.id], values: { [card.id]: total }, cashReceived: paid.cashReceived ?? undefined, date: opt(f.v.date ?? ''),
      counterparty: opt(f.v.buyer ?? ''), venue: opt(f.v.venue ?? ''), paymentMethod: opt(f.v.paymentMethod ?? ''), notes: opt(f.v.notes ?? ''),
      newReceived: named.map((g) => ({ cardName: g.name.trim(), value: toNumberOrNull(g.value) ?? shares.shift() ?? 0 })),
    });
  };

  return (
    <Shell open={open} onClose={onClose} title={`Sell #${card.id}`} submitLabel={how === 'CASH' ? 'Record sale' : 'Record trade'} saving={s.saving} error={s.error} onSubmit={() => s.run(async () => save())}>
      <p className="text-sm text-slate-700">{card.cardName}</p>
      <div className="space-y-1">
        <span className="text-xs font-medium text-slate-600">How were you paid?</span>
        <PaidSwitch value={how} onChange={setHow} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <F label={how === 'CASH' ? 'Sale price *' : 'Total it went for *'} hint={how === 'CASH' ? 'Not including sales tax' : 'Cash and cards together'}><MoneyInput required autoFocus {...f.bind('price')} /></F>
        {how === 'BOTH'
          ? <F label="Cash part *" hint={cash !== null && inCards !== null && inCards > 0 ? `So ${money(inCards)} in cards` : undefined}><MoneyInput required {...f.bind('cash')} /></F>
          : <F label="Date"><TextInput type="date" {...f.bind('date')} /></F>}
      </div>

      {how !== 'CASH' && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-xs font-medium text-slate-600">Cards you got</p>
          {got.map((g, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`Card ${i + 1} you got`} placeholder="2023 Prizm Wembanyama Silver PSA 10" value={g.name} className={cn(inputCls, 'min-w-0 flex-1')}
                onChange={(e) => setGot((r) => r.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
              <input aria-label={`What card ${i + 1} is worth`} inputMode="decimal" value={g.value} className={cn(inputCls, 'w-24 shrink-0')}
                placeholder={g.name.trim() && left > 0 ? String(round2(left / Math.max(1, blanks))) : 'Worth'}
                onChange={(e) => setGot((r) => r.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} />
            </div>
          ))}
          <button type="button" onClick={() => setGot((r) => [...r, { name: '', value: '' }])} className="text-sm font-medium text-brand-700 hover:text-amber-800">Add another card</button>
          <p className="text-[11px] text-slate-500">Already added them, or want to do it later? Leave this blank and pair them on Trades.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        {how === 'BOTH' && <F label="Date"><TextInput type="date" {...f.bind('date')} /></F>}
        <F label="Where"><VenueInput {...f.bind('venue')} /></F>
        {how !== 'TRADE' && <F label={how === 'BOTH' ? 'Cash paid with' : 'Paid with'}><PaymentInput {...f.bind('paymentMethod')} /></F>}
        {how === 'CASH' && (
          <>
            <F label="Sales tax collected"><MoneyInput placeholder="optional" {...f.bind('salesTax')} /></F>
            <F label="Tax remitted by">
              <select className={inputCls} {...f.bind('remitter')}>
                <option value="auto">Auto ({guessed === 'PLATFORM' ? 'Platform' : 'Me'})</option>
                <option value="PLATFORM">Platform (eBay, Whatnot…)</option>
                <option value="ME">Me (I owe my state)</option>
              </select>
            </F>
          </>
        )}
        <F label={how === 'CASH' ? 'Buyer' : 'Traded with'}><TextInput {...f.bind('buyer')} /></F>
        <F label="Notes"><TextInput {...f.bind('notes')} /></F>
      </div>
      <PlPreview proceeds={price} basis={basis} />
    </Shell>
  );
}

function PlPreview({ proceeds, basis }: { proceeds: number | null; basis: number }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
      <span className="text-slate-600">Cost {money(basis)}</span>
      <span>
        Realized P&L{' '}
        <span className={cn('font-semibold', plClass(proceeds === null ? 0 : proceeds - basis))}>
          {proceeds === null ? '—' : money(proceeds - basis, { sign: true })}
        </span>
      </span>
    </div>
  );
}

// ── Expense ───────────────────────────────────────────────────────────────

export function ExpenseDialog({ open, onClose, onDone }: DialogProps) {
  const f = useForm({ date: todayLocal(), category: 'supplies' });
  const s = useSubmit(onClose, onDone);
  return (
    <Shell
      open={open} onClose={onClose} title="Log an expense" submitLabel="Add expense" saving={s.saving} error={s.error} size="md"
      onSubmit={() => s.run(() => api('/api/ledger/expenses', 'POST', {
        description: opt(f.v.description ?? ''), amount: req(f.v.amount ?? '', 'Amount'), category: opt(f.v.category ?? ''),
        date: opt(f.v.date ?? ''), paymentMethod: opt(f.v.paymentMethod ?? ''),
      }))}
    >
      <F label="What for"><TextInput autoFocus placeholder="Toploaders, table fee…" {...f.bind('description')} /></F>
      <div className="grid grid-cols-2 gap-3">
        <F label="Amount *"><MoneyInput required {...f.bind('amount')} /></F>
        <F label="Date"><TextInput type="date" {...f.bind('date')} /></F>
        <F label="Category">
          <input list="expense-cats" className={inputCls} {...f.bind('category')} />
          <datalist id="expense-cats">{['supplies', 'table fee', 'shipping', 'grading', 'travel', 'fees'].map((c) => <option key={c} value={c} />)}</datalist>
        </F>
        <F label="Paid with"><PaymentInput {...f.bind('paymentMethod')} /></F>
      </div>
    </Shell>
  );
}
