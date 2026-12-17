'use client';

import DisposalBadge from '@/components/ledger/DisposalBadge';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft, ArrowLeftRight, DollarSign, Trash2, Undo2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import AddToTrade from '@/components/ledger/AddToTrade';
import CardPhotos from '@/components/ledger/CardPhotos';
import TradedFor from '@/components/ledger/TradedFor';
import { SellDialog } from '@/components/ledger/ActionDialogs';
import TradeBuilder from '@/components/ledger/TradeBuilder';
import { collectionLabel, money, num, plClass, toNumberOrNull, ymd } from '@/components/ledger/format';
import type { ApiCard, ApiShow } from '@/components/ledger/types';
import { api, fetcher } from '@/lib/fetcher';
import { cn } from '@/lib/utils';

interface Activity { id: number; summary: string; source: string; action: string; createdAt: string; undoneAt: string | null }

const inputCls = 'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500';

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

const CARD_TEXT: [keyof ApiCard, string][] = [
  ['cardName', 'Card'], ['subject', 'Player'], ['year', 'Year'], ['setName', 'Set'], ['variation', 'Variation'],
  ['number', 'Card number'], ['category', 'Category'], ['condition', 'Grade / condition'], ['gradedCert', 'Cert #'],
  ['population', 'Population'], ['source', 'Bought at / source'], ['paymentMethod', 'Paid with'], ['location', 'Location'],
];

export default function CardDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, isLoading, mutate } = useSWR<{ card: ApiCard; activity: Activity[] }>(`/api/ledger/cards/${id}`, fetcher);
  const { data: shows } = useSWR<ApiShow[]>('/api/ledger/shows', fetcher);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dialog, setDialog] = useState<null | 'sell' | 'trade'>(null);

  const card = data?.card;
  useEffect(() => {
    if (!card) return;
    const f: Record<string, string> = {};
    for (const [k] of CARD_TEXT) f[k] = (card[k] as string | null) ?? '';
    f.quantity = String(card.quantity);
    f.costBasis = String(num(card.costBasis) ?? '');
    f.currentValue = num(card.currentValue) === null ? '' : String(num(card.currentValue));
    f.dateAcquired = ymd(card.dateAcquired);
    f.acquisitionType = card.acquisitionType;
    f.collection = card.collection;
    f.showId = card.showId === null ? '' : String(card.showId);
    f.notes = card.notes ?? '';
    setForm(f);
  }, [card]);

  if (isLoading) return <LoadingSpinner fullPage />;
  if (error || !card) return <p className="text-slate-600">{error?.message ?? 'Card not found.'}</p>;

  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function run(fn: () => Promise<unknown>, ok: string) {
    setSaving(true);
    setMsg(null);
    try {
      await fn();
      await mutate();
      setMsg({ ok: true, text: ok });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
    } finally {
      setSaving(false);
    }
  }

  const save = () =>
    run(() => {
      const body: Record<string, unknown> = {};
      for (const [k] of CARD_TEXT) body[k] = form[k]?.trim() ? form[k].trim() : null;
      body.cardName = form.cardName?.trim();
      body.quantity = Number(form.quantity) || 1;
      body.costBasis = toNumberOrNull(form.costBasis) ?? 0;
      body.currentValue = toNumberOrNull(form.currentValue);
      body.dateAcquired = form.dateAcquired || null;
      body.acquisitionType = form.acquisitionType;
      body.collection = form.collection;
      body.showId = form.showId ? Number(form.showId) : null;
      body.notes = form.notes?.trim() || null;
      return api(`/api/ledger/cards/${card.id}`, 'PATCH', body);
    }, 'Saved');

  const basis = num(card.costBasis) ?? 0;
  const value = num(card.currentValue);
  const d = card.disposal;

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/inventory" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"><ArrowLeft size={14} /> Inventory</Link>
        {card.status === 'HOLDING' && (
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setDialog('sell')}><DollarSign size={14} /> Sell</Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog('trade')}><ArrowLeftRight size={14} /> Trade</Button>
          </div>
        )}
      </div>

      <div>
        <p className="text-xs text-slate-500">Card #{card.id} · {card.status.toLowerCase()} · {collectionLabel(card.collection)}{card.lotId ? ` · ${card.lotId}` : ''}</p>
        <h2 className="text-lg font-bold text-slate-900 leading-snug">{card.cardName}</h2>
        {d ? <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <DisposalBadge card={card} />
          <span>Cost {money(d.costBasis)}</span>
          <span className={plClass(d.realizedPl)}>Realized {money(d.realizedPl, { sign: true })}</span>
        </div> : <p className="text-sm text-slate-600">
          Cost {money(basis)} · Value {money(value)}
          {value !== null && <span className={cn('ml-1', plClass(value - basis))}>({money(value - basis, { sign: true })})</span>}
        </p>}
      </div>

      <CardPhotos cardId={card.id} />
      <TradedFor gaveIn={card.disposal?.type === 'TRADE' ? card.disposal.tradeId ?? null : null} gotIn={card.receivedInTradeId ?? null} cardId={card.id} />
      <TradeLink card={card} onChanged={() => mutate()} />

      {msg && <p className={cn('rounded-lg px-3 py-2 text-sm', msg.ok ? 'bg-emerald-500/10 text-emerald-700' : 'bg-red-500/10 text-red-700')}>{msg.text}</p>}

      <Card title="Card details" titleAction={<Button size="sm" loading={saving} onClick={save}>Save</Button>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {CARD_TEXT.map(([k, label]) => (
            <Field key={k} label={label} className={k === 'cardName' ? 'sm:col-span-2' : undefined}>
              <input className={inputCls} value={form[k] ?? ''} onChange={set(k)} />
            </Field>
          ))}
          <Field label="Quantity"><input inputMode="numeric" className={inputCls} value={form.quantity ?? ''} onChange={set('quantity')} /></Field>
          <Field label="Cost basis (total)"><input inputMode="decimal" className={inputCls} value={form.costBasis ?? ''} onChange={set('costBasis')} /></Field>
          <Field label="Current value (total)"><input inputMode="decimal" className={inputCls} value={form.currentValue ?? ''} onChange={set('currentValue')} placeholder="unknown" /></Field>
          <Field label="Date acquired"><input type="date" className={inputCls} value={form.dateAcquired ?? ''} onChange={set('dateAcquired')} /></Field>
          <Field label="Acquired via">
            <select className={inputCls} value={form.acquisitionType ?? ''} onChange={set('acquisitionType')}>
              <option value="PURCHASE">Purchase (cash)</option>
              <option value="TRADE_IN">Received in a trade</option>
            </select>
          </Field>
          <Field label="Collection">
            <select className={inputCls} value={form.collection ?? ''} onChange={set('collection')}>
              <option value="BUSINESS">Business (flip inventory)</option>
              <option value="PC">PC (personal collection)</option>
            </select>
          </Field>
          <Field label="Bought at show">
            <select className={inputCls} value={form.showId ?? ''} onChange={set('showId')}>
              <option value="">— not at a show —</option>
              {(shows ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Notes" className="sm:col-span-2"><textarea rows={2} className={inputCls} value={form.notes ?? ''} onChange={set('notes')} /></Field>
        </div>
        {card.disposal && <p className="mt-3 text-xs text-slate-500">Changing the cost of a sold card also updates its sale record and realized P&L.</p>}
      </Card>

      {d && <DisposalEditor key={d.id} cardId={card.id} disposal={d} shows={shows ?? []} onSaved={() => mutate()} />}

      <Card title="History">
        {data!.activity.length === 0 ? (
          <p className="text-sm text-slate-500">No recorded changes.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {data!.activity.map((a) => (
              <li key={a.id} className={cn('flex items-start justify-between gap-3', a.undoneAt && 'opacity-50 line-through')}>
                <div>
                  <p className="text-slate-800">{a.summary}</p>
                  <p className="text-xs text-slate-500">{new Date(a.createdAt).toLocaleString()} · {a.source}</p>
                </div>
                {!a.undoneAt && a.action !== 'undo' && a.source !== 'import' && (
                  <button
                    onClick={() => run(() => api(`/api/ledger/activity/${a.id}/undo`), 'Undone')}
                    className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <Undo2 size={12} /> Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="pt-2">
        <Button
          variant="danger"
          size="sm"
          onClick={async () => {
            if (!window.confirm(`Delete #${card.id}${d ? ' and its sale record' : ''}? You can undo this from the Activity page.`)) return;
            await api(`/api/ledger/cards/${card.id}`, 'DELETE');
            router.push('/inventory');
          }}
        >
          <Trash2 size={14} /> Delete card
        </Button>
      </div>

      <SellDialog open={dialog === 'sell'} card={card} onClose={() => setDialog(null)} onDone={() => mutate()} />
      {dialog === 'trade' && (
        <TradeBuilder initialGiven={card} onClose={() => setDialog(null)} onSaved={(id) => { setDialog(null); router.push(`/trades?trade=${id}`); }} />
      )}
    </div>
  );
}

/** Put this card in a trade, or take it out of the one it came from. */
function TradeLink({ card, onChanged }: { card: ApiCard; onChanged: () => void }) {
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const got = card.receivedInTradeId ?? null;
  async function unlink() {
    setErr(null);
    try {
      await api(`/api/ledger/trades/${got}/link`, 'POST', { cardIds: [card.id], unlink: true });
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button size="sm" variant="secondary" onClick={() => setPicking(true)}>{got !== null || card.disposal?.tradeId ? 'Add to another trade' : 'Add to a trade'}</Button>
      {got !== null && <button onClick={unlink} className="text-xs text-slate-600 hover:text-slate-800">Not from trade #{got}? Unlink it</button>}
      {err && <span className="w-full text-xs text-red-700">{err}</span>}
      {picking && (
        <AddToTrade
          cards={[{ id: card.id, cardName: card.cardName, dateAcquired: card.dateAcquired, status: card.status, disposedOn: card.disposal?.date ?? null }]}
          onClose={() => setPicking(false)} onDone={() => { setPicking(false); onChanged(); }}
        />
      )}
    </div>
  );
}

function DisposalEditor({ cardId, disposal: d, shows, onSaved }: { cardId: number; disposal: NonNullable<ApiCard['disposal']>; shows: ApiShow[]; onSaved: () => void }) {
  const init = () => ({
    type: d.type, date: ymd(d.date), proceeds: String(num(d.proceeds) ?? ''), venue: d.venue ?? '', paymentMethod: d.paymentMethod ?? '',
    salesTax: num(d.salesTax) === null ? '' : String(num(d.salesTax)), taxRemittedBy: d.taxRemittedBy ?? '',
    cashPaid: num(d.cashPaid) === null ? '' : String(num(d.cashPaid)), cashReceived: num(d.cashReceived) === null ? '' : String(num(d.cashReceived)),
    counterparty: d.counterparty ?? '', notes: d.notes ?? '', showId: d.showId === null ? '' : String(d.showId),
  });
  const [f, setF] = useState(init);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof ReturnType<typeof init>) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const orig = init();
      const body: Record<string, unknown> = {};
      const changed = (k: keyof typeof orig) => f[k] !== orig[k];
      if (changed('type')) body.type = f.type;
      if (changed('date')) body.date = f.date;
      if (changed('proceeds')) body.proceeds = toNumberOrNull(f.proceeds) ?? 0;
      for (const k of ['venue', 'paymentMethod', 'counterparty', 'notes'] as const) if (changed(k)) body[k] = f[k].trim() || null;
      for (const k of ['salesTax', 'cashPaid', 'cashReceived'] as const) if (changed(k)) body[k] = toNumberOrNull(f[k]);
      if (changed('taxRemittedBy')) body.taxRemittedBy = f.taxRemittedBy || null;
      if (changed('showId')) body.showId = f.showId ? Number(f.showId) : null;
      if (Object.keys(body).length) await api(`/api/ledger/disposals/${d.id}`, 'PATCH', body);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card
      title={d.type === 'SALE' ? 'Cash sale' : 'Trade'}
      titleAction={<Button size="sm" loading={saving} onClick={save}>Save</Button>}
    >
      <p className="mb-3 text-sm">
        Proceeds {money(d.proceeds)} − cost {money(d.costBasis)} = <span className={cn('font-semibold', plClass(d.realizedPl))}>{money(d.realizedPl, { sign: true })}</span>
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Type">
          <select className={inputCls} value={f.type} onChange={set('type')}>
            <option value="SALE">Cash sale (taxable)</option>
            <option value="TRADE">Trade (card for card)</option>
          </select>
        </Field>
        <Field label="Date"><input type="date" className={inputCls} value={f.date} onChange={set('date')} /></Field>
        <Field label="Proceeds"><input inputMode="decimal" className={inputCls} value={f.proceeds} onChange={set('proceeds')} /></Field>
        <Field label="Show">
          <select className={inputCls} value={f.showId} onChange={set('showId')}>
            <option value="">— not at a show —</option>
            {shows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Venue"><input className={inputCls} value={f.venue} onChange={set('venue')} /></Field>
        <Field label="Payment method"><input className={inputCls} value={f.paymentMethod} onChange={set('paymentMethod')} /></Field>
        <Field label="Sales tax collected"><input inputMode="decimal" className={inputCls} value={f.salesTax} onChange={set('salesTax')} /></Field>
        <Field label="Tax remitted by">
          <select className={inputCls} value={f.taxRemittedBy} onChange={set('taxRemittedBy')}>
            <option value="">— unspecified —</option>
            <option value="PLATFORM">Platform</option>
            <option value="ME">Me</option>
          </select>
        </Field>
        {f.type === 'TRADE' && (
          <>
            <Field label="Cash I paid"><input inputMode="decimal" className={inputCls} value={f.cashPaid} onChange={set('cashPaid')} /></Field>
            <Field label="Cash I received"><input inputMode="decimal" className={inputCls} value={f.cashReceived} onChange={set('cashReceived')} /></Field>
          </>
        )}
        <Field label="Counterparty"><input className={inputCls} value={f.counterparty} onChange={set('counterparty')} /></Field>
        <Field label="Notes"><input className={inputCls} value={f.notes} onChange={set('notes')} /></Field>
      </div>
      {f.type === 'TRADE' && <p className="mt-2 text-xs text-slate-500">Changing trade cash moves proceeds and P&L by the same amount; the card&apos;s FMV stays the same.</p>}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      <div className="mt-4 border-t border-slate-200 pt-3">
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            if (!window.confirm(`Remove this ${d.type === 'SALE' ? 'sale' : 'trade'} and put #${cardId} back in inventory?`)) return;
            await api(`/api/ledger/disposals/${d.id}`, 'DELETE');
            onSaved();
          }}
        >
          <Undo2 size={14} /> Not sold: return to inventory
        </Button>
      </div>
    </Card>
  );
}
