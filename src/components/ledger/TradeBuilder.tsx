'use client';

import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { ArrowRightLeft, Plus, Search, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import CardFace, { usePicture } from '@/components/ledger/CardFace';
import { money, num } from '@/components/ledger/format';
import type { ApiCard } from '@/components/ledger/types';
import { api, fetcher } from '@/lib/fetcher';
import { gradeOf } from '@/lib/ledger/suggest';
import { tradePreview, tradeVerdict, type PreviewReceived } from '@/lib/ledger/tradeBuilder';
import type { TradeSummary } from '@/lib/ledger/tradeBook';
import { uploadCardPhoto } from '@/lib/photo';
import { cn } from '@/lib/utils';

/**
 * Trade analyzer, laid out like a basketball game's trade screen: cards going
 * out on the left, cards coming in on the right, pictures on every card, and a
 * meter in the middle saying who wins. "I gave this card and $100 for these 4 cards":
 * pick cards from anywhere in your inventory (held, sold or already traded),
 * type in ones that aren't in it yet, add cash either way, and mark what each
 * card was worth in the trade. Shows whether you won at the trade and where
 * you stand now vs your cost. Also edits an existing trade.
 */

interface Picked {
  id: number;
  cardName: string;
  status: ApiCard['status'];
  /** Your cost (cards you gave). */
  cost: number;
  /** Today: sold price, or current value if held; null = held with no value set. */
  value: number | null;
  /** Suggested trade value: what it was worth in this trade. */
  tradeValue: number;
  /** Already part of the trade being edited. */
  locked?: boolean;
  /** A card you got that you've since traded on: the trade it went into. */
  rolledInto?: number | null;
}

interface NewCard {
  key: number;
  cardName: string;
  value: string;
  /** Photo picked before saving; uploaded once the card exists. */
  photo?: string;
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** What a sold/traded card went for (its sale price; for a trade, cash included). */
function disposalValue(d: NonNullable<ApiCard['disposal']>): number {
  return num(d.proceeds) ?? 0;
}

function givenFromCard(c: ApiCard): Picked {
  const cost = num(c.costBasis) ?? 0;
  const cur = num(c.currentValue);
  const out = c.disposal ? disposalValue(c.disposal) : null;
  return { id: c.id, cardName: c.cardName, status: c.status, cost, value: out ?? cur, tradeValue: Math.round((out ?? cur ?? cost) * 100) / 100 };
}

function receivedFromCard(c: ApiCard): Picked {
  const cost = num(c.costBasis) ?? 0;
  const sold = c.disposal ? num(c.disposal.proceeds) : null;
  const rolledInto = c.disposal?.type === 'TRADE' ? c.disposal.tradeId ?? null : null;
  return { id: c.id, cardName: c.cardName, status: c.status, cost, value: sold ?? num(c.currentValue), tradeValue: cost, rolledInto };
}

const inputCls = 'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500';

export default function TradeBuilder({ addTo, initialGiven, onClose, onSaved }: {
  /** Edit this trade (add cards, change values). */
  addTo?: TradeSummary | null;
  /** Start a new trade with this card already under "You gave". */
  initialGiven?: ApiCard | null;
  onClose: () => void;
  onSaved: (tradeId: number) => void;
}) {
  const [date, setDate] = useState(addTo?.date ?? today());
  const [counterparty, setCounterparty] = useState(addTo?.counterparty ?? '');
  const [given, setGiven] = useState<Picked[]>(() => [
    ...(addTo?.given ?? []).map((g) => {
      const sale = Math.round((g.tradeValue + g.cashReceived - g.cashPaid) * 100) / 100;
      return { id: g.cardId, cardName: g.cardName, status: 'TRADED' as const, cost: g.cost, value: sale, tradeValue: sale, locked: true };
    }),
    ...(initialGiven ? [givenFromCard(initialGiven)] : []),
  ]);
  const [received, setReceived] = useState<Picked[]>(() =>
    (addTo?.received ?? []).map((r) => ({ id: r.id, cardName: r.cardName, status: r.status, cost: r.cost, value: r.value, tradeValue: r.basis, locked: true, rolledInto: r.rolledIntoTradeId }))
  );
  const [values, setValues] = useState<Record<number, string>>({});
  const [newCards, setNewCards] = useState<NewCard[]>([]);
  const [cashPaid, setCashPaid] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState<'out' | 'in' | null>(null);
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  // A card you got in an earlier trade costs what you paid at the start of that chain (the Trades page's
  // cost), not its recorded trade value, so gains on a chain of trades are counted once.
  const { data: book } = useSWR<{ trades: TradeSummary[] }>('/api/ledger/trades', fetcher);
  const chainCost = useMemo(() => new Map((book?.trades ?? []).flatMap((t) => t.received.map((r) => [r.id, r.cost] as const))), [book]);
  const costOf = (g: Picked) => (g.locked ? g.cost : chainCost.get(g.id) ?? g.cost);

  const lockedCash = (addTo?.given ?? []).reduce((s, g) => ({ paid: s.paid + g.cashPaid, got: s.got + g.cashReceived }), { paid: 0, got: 0 });
  const taken = new Set([...given, ...received].map((p) => p.id));
  const tv = (p: Picked) => (values[p.id] !== undefined ? Number(values[p.id]) || 0 : p.tradeValue);
  const setTv = (id: number, v: string) => setValues((x) => ({ ...x, [id]: v }));

  const newValid = newCards.filter((n) => n.cardName.trim());
  const paid = lockedCash.paid + (Number(cashPaid) || 0);
  const got = lockedCash.got + (Number(cashReceived) || 0);
  const preview = tradePreview({
    given: given.map((g) => ({ cost: costOf(g), value: tv(g) })),
    received: received.map((r): PreviewReceived => ({ basis: tv(r), value: r.value, rolled: !!r.rolledInto })).concat(newValid.map((n) => ({ basis: Number(n.value) || 0, value: Number(n.value) || 0 }))),
    cashPaid: paid,
    cashReceived: got,
  });
  const gaveValue = given.reduce((s, g) => s + tv(g), 0) + paid - got;
  const gotValue = received.reduce((s, r) => s + tv(r), 0) + newValid.reduce((s, n) => s + (Number(n.value) || 0), 0);
  const gotCount = received.length + newValid.length;
  const newGiven = given.filter((g) => !g.locked);
  const newReceived = received.filter((r) => !r.locked);
  const canSave = addTo ? true : newGiven.length > 0 && (gotCount > 0 || paid > 0 || got > 0);

  /** The trade is saved by now, so a photo that fails never loses it. */
  async function savePhotos(tradeId: number) {
    const shots = newValid.filter((n) => n.photo);
    if (!shots.length) return;
    try {
      const { trades } = (await fetcher('/api/ledger/trades')) as { trades: TradeSummary[] };
      const had = new Set(received.map((x) => x.id));
      const made = (trades.find((t) => t.id === tradeId)?.received ?? []).filter((x) => !had.has(x.id));
      for (const n of shots) {
        const k = made.findIndex((x) => x.cardName === n.cardName.trim());
        if (k >= 0) await uploadCardPhoto(made.splice(k, 1)[0].id, n.photo!);
      }
    } catch (e) {
      console.warn('Trade saved, photo not saved', e);
    }
  }

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const r = await api<{ tradeId: number }>('/api/ledger/trades', 'POST', {
        tradeId: addTo?.id ?? null,
        date,
        counterparty: counterparty.trim() || null,
        given: newGiven.map((g) => g.id),
        received: newReceived.map((g) => g.id),
        newReceived: newValid.map((n) => ({ cardName: n.cardName.trim(), value: Number(n.value) || 0 })),
        cashPaid: Number(cashPaid) || undefined,
        cashReceived: Number(cashReceived) || undefined,
        values: Object.fromEntries([...given, ...received].map((p) => [p.id, Math.round(tv(p) * 100) / 100])),
      });
      await savePhotos(r.tradeId);
      onSaved(r.tradeId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save the trade');
    } finally {
      setSaving(false);
    }
  }

  const saveBar = (
    <div className="space-y-2">
      <Button onClick={save} loading={saving} disabled={!canSave} className="w-full"><ArrowRightLeft size={16} /> {addTo ? 'Save changes' : 'Make the trade'}</Button>
      <p className="text-center text-[11px] text-slate-600">Nothing changes until you tap this. You can undo it from Activity.</p>
      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-red-700">{err}</p>}
    </div>
  );
  const verdict = tradeVerdict(gaveValue, gotValue);
  const ready = given.length > 0 && gotCount > 0;
  const tile = (p: Picked, side: 'out' | 'in') => {
    const note = side === 'out'
      ? `Cost ${money(costOf(p))}`
      : p.rolledInto ? `Traded on in #${p.rolledInto}` : p.value === null ? 'No value set' : `${p.status === 'HOLDING' ? 'Worth' : 'Sold'} ${money(p.value)}`;
    return (
      <Tile
        key={p.id} side={side} name={p.cardName} cardId={p.id} note={note}
        value={values[p.id] ?? String(Math.round(p.tradeValue * 100) / 100)} onValue={(v) => setTv(p.id, v)}
        onRemove={p.locked ? undefined : () => (side === 'out' ? setGiven : setReceived)((x) => x.filter((y) => y.id !== p.id))}
      />
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Trade analyzer" className="fixed inset-0 z-[60] !m-0 flex flex-col overflow-y-auto bg-slate-50 text-sm">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-3 py-3 sm:px-6">
          <h2 className="mr-auto text-lg font-black uppercase italic tracking-tight text-slate-900 sm:text-2xl">{addTo ? `Trade #${addTo.id}` : 'Trade analyzer'}</h2>
          <div className="order-last flex w-full gap-2 sm:order-none sm:w-auto">
            <input type="date" aria-label="Date" value={date} disabled={!!addTo} onChange={(e) => setDate(e.target.value)} className={cn(inputCls, 'w-36 shrink-0 py-1.5', addTo && 'opacity-60')} />
            <input value={counterparty} aria-label="Traded with" onChange={(e) => setCounterparty(e.target.value)} placeholder="Trading with" className={cn(inputCls, 'min-w-0 py-1.5 sm:w-44')} />
          </div>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900" aria-label="Close"><X size={20} /></button>
        </div>
      </header>

      <div className="relative mx-auto grid w-full max-w-7xl flex-1 grid-cols-2 content-start gap-x-2.5 gap-y-4 px-2.5 py-4 sm:gap-x-5 sm:px-6 lg:grid-cols-[1fr_17rem_1fr]">
        {/* The call. Top of the screen on a phone, between the two sides on a computer. */}
        <section className="col-span-2 lg:order-2 lg:col-span-1 lg:pt-10">
          <div className="lg:sticky lg:top-24">
            <p className={cn('text-center text-3xl font-black uppercase italic tracking-tight sm:text-4xl', !ready ? 'text-slate-500' : verdict.call === 'win' ? 'text-emerald-700' : verdict.call === 'lose' ? 'text-rose-700' : 'text-amber-700')}>
              {!ready ? 'Add cards' : verdict.call === 'win' ? 'You win' : verdict.call === 'lose' ? 'You lose' : 'Fair trade'}
            </p>
            <p className="mt-0.5 text-center text-sm text-slate-700">
              {!ready ? 'Pick what goes out and what comes in.' : verdict.diff === 0 ? 'Dead even' : (
                <>You come out <b className="tabular-nums text-slate-900">{money(Math.abs(verdict.diff))}</b> {verdict.diff > 0 ? 'ahead' : 'behind'}{verdict.pct !== null && ` (${Math.abs(verdict.pct)}%)`}</>
              )}
            </p>
            <div className="relative mt-3 h-4 -skew-x-12 overflow-hidden rounded bg-slate-100" role="img" aria-label={`Out ${money(gaveValue)}, in ${money(gotValue)}`}>
              <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-700 to-rose-500 transition-all duration-500" style={{ width: `${100 - verdict.share}%` }} />
              <div className="absolute inset-y-0 right-0 bg-gradient-to-l from-emerald-700 to-emerald-500 transition-all duration-500" style={{ width: `${verdict.share}%` }} />
              <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white" />
            </div>
            <div className="mt-1.5 flex justify-between text-xs font-semibold tabular-nums">
              <span className="text-rose-700">Out {money(gaveValue)}</span><span className="text-emerald-700">In {money(gotValue)}</span>
            </div>

            <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-200 pt-3 text-center lg:grid-cols-1 lg:gap-1.5 lg:text-left">
              <Stat label="What it cost you" value={money(preview.putIn)} />
              <Stat label="Worth today" value={preview.unvalued && !preview.gotValue ? 'Unknown' : money(preview.gotValue)} />
              <Stat label={preview.result < 0 ? 'Down today' : 'Up today'} value={money(Math.abs(preview.result))} cls={gotCount === 0 ? undefined : preview.result > 0 ? 'text-emerald-700' : preview.result < 0 ? 'text-rose-700' : undefined} />
            </dl>
            {preview.unvalued > 0 && (
              <p className="mt-2 text-xs text-amber-700">{preview.unvalued} incoming card{preview.unvalued === 1 ? ' has' : 's have'} no value today, so the last two leave {preview.unvalued === 1 ? 'it' : 'them'} out.</p>
            )}
            <div className="mt-4 hidden lg:block">{saveBar}</div>
          </div>
        </section>

        <Board side="out" title="Going out" total={gaveValue - paid + got} count={given.length} cashLabel="Cash you add" cash={cashPaid} onCash={setCashPaid} saved={lockedCash.paid} onAdd={() => setPicking('out')}>
          {given.map((p) => tile(p, 'out'))}
        </Board>
        <Board side="in" title="Coming in" total={gotValue} count={gotCount} cashLabel="Cash you get" cash={cashReceived} onCash={setCashReceived} saved={lockedCash.got} onAdd={() => setPicking('in')}>
          {received.map((p) => tile(p, 'in'))}
          {newCards.map((n) => {
            const set = (patch: Partial<NewCard>) => setNewCards((x) => x.map((y) => (y.key === n.key ? { ...y, ...patch } : y)));
            return (
              <Tile
                key={`n${n.key}`} side="in" name={n.cardName} src={n.photo} note="New to your inventory" value={n.value} onValue={(v) => set({ value: v })}
                onPhoto={(photo) => set({ photo })} onRemove={() => setNewCards((x) => x.filter((y) => y.key !== n.key))}
              />
            );
          })}
        </Board>
      </div>

      <footer className="sticky bottom-0 z-20 border-t border-slate-200 bg-white/95 px-3 py-3 backdrop-blur lg:hidden">{saveBar}</footer>

      {picking && (
        <Picker
          side={picking} taken={taken} onClose={() => setPicking(null)}
          onPick={(c) => {
            if (picking === 'out') setGiven((x) => [...x, givenFromCard(c)]);
            else setReceived((x) => [...x, receivedFromCard(c)]);
            setPicking(null);
          }}
          onNew={(cardName, value) => { setNewCards((x) => [...x, { key: Date.now(), cardName, value }]); setPicking(null); }}
        />
      )}
    </div>
  );
}

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="lg:flex lg:items-baseline lg:justify-between">
      <dt className="text-[11px] text-slate-600 lg:text-xs">{label}</dt>
      <dd className={cn('font-bold tabular-nums text-slate-900', cls)}>{value}</dd>
    </div>
  );
}

const SIDE = {
  out: { bar: 'from-rose-600 to-rose-800', plate: 'bg-rose-600', slot: 'hover:border-rose-400 hover:text-rose-700', ring: 'border-rose-500/30', order: 'lg:order-1' },
  in: { bar: 'from-emerald-600 to-emerald-800', plate: 'bg-emerald-600', slot: 'hover:border-emerald-400 hover:text-emerald-700', ring: 'border-emerald-500/30', order: 'lg:order-3' },
};

/** One team's side of the table. */
function Board({ side, title, total, count, cashLabel, cash, onCash, saved, onAdd, children }: {
  side: 'out' | 'in';
  title: string;
  total: number;
  count: number;
  cashLabel: string;
  cash: string;
  onCash: (v: string) => void;
  /** Cash already saved on the trade being edited. */
  saved: number;
  onAdd: () => void;
  children: React.ReactNode;
}) {
  const t = SIDE[side];
  return (
    <section className={cn('min-w-0', t.order)} aria-label={title}>
      <div className={cn('flex -skew-x-6 flex-wrap items-baseline justify-between gap-x-2 rounded bg-gradient-to-r px-3 py-1.5 text-white', t.bar)}>
        <h3 className="text-sm font-black uppercase italic sm:text-lg">{title}</h3>
        <span className="text-xs font-semibold tabular-nums">{count} · {money(total)}</span>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2.5 min-[560px]:grid-cols-2">
        {children}
        <button onClick={onAdd} className={cn('flex min-h-[7rem] flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-slate-300 text-slate-700', t.slot, count === 0 && 'aspect-[5/7]')}>
          <Plus size={26} /><span className="text-xs font-bold uppercase italic">Add card</span>
        </button>
      </div>
      <label className={cn('mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2', t.ring)}>
        <span className="text-xs text-slate-700">{cashLabel}{saved > 0 && <span className="block text-[11px] text-slate-600">{money(saved)} already in</span>}</span>
        <MoneyInput value={cash} onChange={onCash} placeholder="0" className="w-24" />
      </label>
    </section>
  );
}

/** A card on the table: picture, grade badge, name, and what it counts for in this trade. */
function Tile({ side, name, cardId, src, note, value, onValue, onRemove, onPhoto }: {
  side: 'out' | 'in';
  name: string;
  cardId?: number;
  src?: string;
  note: string;
  value: string;
  onValue: (v: string) => void;
  onRemove?: () => void;
  onPhoto?: (url: string) => void;
}) {
  const grade = gradeOf(name);
  return (
    <article className={cn('relative animate-slide-up overflow-hidden rounded-xl border bg-white shadow-sm', SIDE[side].ring)}>
      <div className="relative p-1.5">
        <CardFace cardId={cardId} name={name} src={src} camera onPick={onPhoto} />
        {grade && (
          <span className={cn('absolute bottom-3 left-0 -skew-x-12 px-2 py-0.5 text-white shadow-lg', SIDE[side].plate)}>
            <span className="mr-1 text-[10px] font-semibold">{grade.company}</span><span className="text-lg font-black italic leading-none">{grade.grade}</span>
          </span>
        )}
        {onRemove && <button onClick={onRemove} className="absolute right-2.5 top-2.5 rounded-full bg-black/75 p-1.5 text-white hover:bg-black" aria-label={`Take ${name} out`}><X size={14} /></button>}
      </div>
      <div className="space-y-1.5 px-2 pb-2">
        <p title={name} className="line-clamp-3 min-h-[2.4em] text-xs font-semibold leading-tight text-slate-900">{name}</p>
        <p className="text-[11px] text-slate-600">{cardId !== undefined && `#${cardId} · `}{note}</p>
        <MoneyInput label={`Trade value of ${name}`} value={value} onChange={onValue} placeholder="Value" />
      </div>
    </article>
  );
}

function MoneyInput({ value, onChange, placeholder, className, label }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; label?: string }) {
  return (
    <div className={cn('relative', className)}>
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">$</span>
      <input
        aria-label={label} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))} onFocus={(e) => e.target.select()} placeholder={placeholder}
        className={cn(inputCls, 'py-1.5 pl-6 text-right font-bold tabular-nums')}
      />
    </div>
  );
}

/** Pick a card for one side: type any part of its name, or add one that isn't in the app. */
function Picker({ side, taken, onPick, onNew, onClose }: { side: 'out' | 'in'; taken: Set<number>; onPick: (c: ApiCard) => void; onNew: (name: string, value: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [price, setPrice] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isLoading } = useSWR<ApiCard[]>(debounced.length >= 2 || /^\d+$/.test(debounced) ? `/api/ledger/cards?status=all&q=${encodeURIComponent(debounced)}` : null, fetcher);
  // Going out: cards you still have come first.
  const results = (data ?? []).filter((c) => !taken.has(c.id))
    .sort((a, b) => (side === 'out' ? Number(b.status === 'HOLDING') - Number(a.status === 'HOLDING') : 0)).slice(0, 12);
  const isName = side === 'in' && debounced.length >= 6 && !/^[#$]?\d+$/.test(debounced);
  const seen = usePicture(isName && !isLoading ? { q: debounced } : null);

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 sm:items-start sm:p-6 sm:pt-24" onClick={onClose}>
      <div role="dialog" aria-label={side === 'out' ? 'Pick a card going out' : 'Pick a card coming in'} onClick={(e) => e.stopPropagation()} className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-t-2xl border border-slate-200 bg-white sm:rounded-2xl">
        <div className="flex items-center gap-2 p-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a card"
              onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && results[0] && q.trim() === debounced) onPick(results[0]); }}
              placeholder={side === 'out' ? 'Card going out: wemby purple, #123' : 'Card coming in: 2018 Update Soto PSA 10'} className={cn(inputCls, 'py-2.5 pl-9')}
            />
          </div>
          <button onClick={onClose} aria-label="Close search" className="p-2 text-slate-600 hover:text-slate-900"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-3 pb-3">
          {!debounced && <p className="pb-3 text-slate-600">{side === 'out' ? 'Type any part of the name, or the card number.' : 'Type the card. If it isn’t yours yet, you can add it right here.'}</p>}
          {isLoading && <p className="py-2 text-slate-600">Searching…</p>}
          {debounced && !isLoading && results.length === 0 && !isName && <p className="py-2 text-slate-600">No card matches.</p>}

          {isName && !isLoading && (
            <form onSubmit={(e) => { e.preventDefault(); onNew(q.trim(), price); }} className="mb-2 flex items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2.5">
              <CardFace name={debounced} className="w-16 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-slate-900">Not in your inventory yet: <b>{q.trim()}</b></p>
                {seen?.ask && (
                  <button type="button" onClick={() => setPrice(String(seen.ask))} className="text-left text-xs text-brand-700 underline">
                    {seen.listings} eBay sellers ask about {money(seen.ask)}. Tap to use it, but sales usually run lower.
                  </button>
                )}
                <div className="flex gap-2"><MoneyInput label="What it's worth" value={price} onChange={setPrice} placeholder="Worth" className="w-28" /><Button size="sm" type="submit"><Plus size={14} /> Add</Button></div>
              </div>
            </form>
          )}

          <ul className="divide-y divide-slate-200">
            {results.map((c) => {
              const val = c.disposal ? num(c.disposal.proceeds) : num(c.currentValue);
              return (
                <li key={c.id}>
                  <button onClick={() => onPick(c)} className="flex w-full items-center gap-3 py-2 text-left hover:bg-slate-50">
                    <CardFace cardId={c.id} name={c.cardName} className="w-12 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-slate-900">{c.cardName}</p>
                      <p className="text-xs text-slate-600">
                        #{c.id} · {c.status === 'HOLDING' ? 'you have it' : c.status.toLowerCase()} · {c.collection === 'PC' ? 'PC' : 'Business'} · cost {money(num(c.costBasis) ?? 0)}
                        {c.receivedInTradeId ? ` · got in trade #${c.receivedInTradeId}` : ''}{c.disposal?.tradeId ? ` · in trade #${c.disposal.tradeId}` : ''}
                      </p>
                    </div>
                    {val !== null && <span className="shrink-0 font-bold tabular-nums text-slate-900">{money(val)}</span>}
                    <Plus size={18} className="shrink-0 text-brand-700" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
