'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft, Download, Search, Upload } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { PaidSwitch } from '@/components/ledger/PaidWith';
import { money, num, toNumberOrNull, ymd } from '@/components/ledger/format';
import type { ApiDisposal } from '@/components/ledger/types';
import { api, fetcher, upload } from '@/lib/fetcher';
import { paidHow, paidHowPatch, type PaidHow } from '@/lib/ledger/rules';
import { spreadCash, type BackfillResult, type PaidChange } from '@/lib/ledger/saleBackfill';
import { textMatches } from '@/lib/ledger/search';
import { cn } from '@/lib/utils';

const URL = '/api/ledger/disposals/backfill';
const STEP = 60;
/** Saved in groups: each is one undo, and small enough to finish on a slow connection. */
const GROUP = 40;

interface Row { id: number; cardId: number; name: string; date: string; where: string; total: number; how: PaidHow; cash: number | null; search: string }
/** What you've changed but not saved. `cash` stays as typed. */
interface Edit { how: PaidHow; cash: string }

const read = (s: string) => { try { return toNumberOrNull(s); } catch { return null; } };
function bad(r: Row, e: Edit): string | null {
  try { paidHowPatch(r.total, e.how, read(e.cash)); return null; } catch (x) { return x instanceof Error ? x.message : 'Check this'; }
}

export default function BackfillPage() {
  const now = new Date().getFullYear();
  const [year, setYear] = useState(String(now));
  const { data, mutate } = useSWR<ApiDisposal[]>(`/api/ledger/disposals${year ? `?year=${year}` : ''}`, fetcher);
  const [q, setQ] = useState('');
  const [where, setWhere] = useState('');
  const [min, setMin] = useState('');
  const [show, setShow] = useState<PaidHow | '' | 'CHANGED'>('');
  const [big, setBig] = useState(true);
  const [limit, setLimit] = useState(STEP);
  const [edits, setEdits] = useState<Map<number, Edit>>(new Map());
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [group, setGroup] = useState<PaidHow | null>(null);
  const [groupCash, setGroupCash] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [problems, setProblems] = useState<BackfillResult['problems']>([]);
  const file = useRef<HTMLInputElement>(null);

  const rows = useMemo<Row[]>(() => (data ?? []).map((d) => {
    const at = d.show?.name ?? d.venue ?? '';
    const cash = num(d.cashReceived) || null;
    return {
      id: d.id, cardId: d.cardId, name: d.card?.cardName ?? '', date: ymd(d.date), where: at, total: num(d.proceeds) ?? 0,
      how: paidHow({ type: d.type, cashReceived: cash }), cash, search: `#${d.cardId} ${d.card?.cardName ?? ''} ${d.card?.subject ?? ''} ${at} ${ymd(d.date)}`,
    };
  }), [data]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const places = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) if (r.where) n.set(r.where, (n.get(r.where) ?? 0) + 1);
    return Array.from(n).sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const list = useMemo(() => {
    const floor = read(min) ?? 0;
    const l = rows.filter((r) => r.total >= floor && (!where || r.where === where) && (!q.trim() || textMatches(q, r.search))
      && (!show || (show === 'CHANGED' ? edits.has(r.id) : r.how === show)));
    return big ? [...l].sort((a, b) => b.total - a.total) : l;
  }, [rows, q, where, min, show, big, edits]);

  const same = (r: Row, e: Edit) => e.how === r.how && (e.how !== 'BOTH' || read(e.cash) === r.cash);
  const put = (changes: [number, Edit][]) => setEdits((m) => {
    const n = new Map(m);
    for (const [id, e] of changes) { const r = byId.get(id); if (!r || same(r, e)) n.delete(id); else n.set(id, e); }
    return n;
  });
  const toggle = (id: number) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const allPicked = list.length > 0 && list.every((r) => picked.has(r.id));

  const changed = Array.from(edits).flatMap(([id, e]) => { const r = byId.get(id); return r ? [{ r, e }] : []; });
  const wrong = changed.filter(({ r, e }) => bad(r, e));
  const elsewhere = edits.size - changed.length;

  function applyGroup() {
    if (!group) return;
    const chosen = rows.filter((r) => picked.has(r.id));
    if (group === 'BOTH') {
      const cash = read(groupCash);
      const total = chosen.reduce((s, r) => s + r.total, 0);
      if (!cash || cash >= total) { setErr(`Type the cash part: more than $0 and less than ${money(total)}.`); return; }
      const parts = spreadCash(chosen.map((r) => r.total), cash);
      put(chosen.map((r, i) => [r.id, { how: 'BOTH', cash: String(parts[i]) }]));
    } else put(chosen.map((r) => [r.id, { how: group, cash: '' }]));
    setErr(null);
    setPicked(new Set());
    setGroup(null);
    setGroupCash('');
  }

  async function take(f: File) {
    setBusy('Reading your sheet');
    setErr(null);
    setMsg(null);
    try {
      const form = new FormData();
      form.append('file', f);
      const r = await upload<BackfillResult>(URL, form);
      setEdits((m) => { const n = new Map(m); for (const c of r.changes) n.set(c.id, { how: c.how, cash: c.cash === null ? '' : String(c.cash) }); return n; });
      setProblems(r.problems);
      setMsg(`${r.changes.length} change${r.changes.length === 1 ? '' : 's'} found in ${f.name}, ${r.same} already right${r.blank ? `, ${r.blank} left blank` : ''}. ${r.changes.length ? 'Look them over, then save.' : ''}`);
      if (r.changes.length) { setYear(''); setShow('CHANGED'); setQ(''); setWhere(''); setMin(''); }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read that file');
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    const todo: PaidChange[] = changed.map(({ r, e }) => ({ id: r.id, how: e.how, cash: e.how === 'BOTH' ? read(e.cash) : null }));
    setErr(null);
    setMsg(null);
    let done = 0;
    try {
      for (let i = 0; i < todo.length; i += GROUP) {
        setBusy(`Saving ${done} of ${todo.length}`);
        const part = todo.slice(i, i + GROUP);
        await api(URL, 'PATCH', { changes: part, more: i + GROUP < todo.length });
        done += part.length;
        setEdits((m) => { const n = new Map(m); part.forEach((c) => n.delete(c.id)); return n; });
      }
      setMsg(`Saved ${done} change${done === 1 ? '' : 's'}. You can undo from Activity.`);
      setShow('');
      setProblems([]);
    } catch (e) {
      setErr(`${done ? `Saved ${done}, then it stopped. The rest are still here. ` : ''}${e instanceof Error ? e.message : 'Could not save'}`);
    } finally {
      await mutate();
      setBusy(null);
    }
  }

  const field = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400';
  return (
    <div className="space-y-4">
      <Link href="/sales" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"><ArrowLeft size={14} /> Sales</Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Cash or trade, in bulk</h1>
          <p className="mt-1 max-w-xl text-sm text-slate-700">Change them here, or download the sheet, fill in the last two columns and upload it. Nothing saves until you press Save. Trades come off your sales tax.</p>
        </div>
        <div className="flex gap-2">
          <a href={`${URL}${year ? `?year=${year}` : ''}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"><Download size={15} /> Download sheet</a>
          <Button variant="secondary" disabled={!!busy} onClick={() => file.current?.click()}><Upload size={15} /> Upload sheet</Button>
          <input ref={file} type="file" accept=".xlsx,.xls,.csv" aria-label="Filled-in sheet" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }} />
        </div>
      </div>

      {msg && <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{msg}</p>}
      {err && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}
      {problems.length > 0 && (
        <details open className="rounded-lg border border-amber-500/40 bg-amber-500/[0.07] px-3 py-2 text-sm text-amber-800">
          <summary className="cursor-pointer font-medium">{problems.length} row{problems.length === 1 ? '' : 's'} to check in your sheet</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-amber-800">{problems.map((p, i) => <li key={i}>Row {p.row}, {p.text}</li>)}</ul>
        </details>
      )}

      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
        <div className="relative col-span-2 md:min-w-[14rem] md:flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(STEP); }} aria-label="Search" placeholder="Card, player, #number or date" className={cn(field, 'w-full pl-9')} />
        </div>
        <select aria-label="Show or venue" value={where} onChange={(e) => { setWhere(e.target.value); setLimit(STEP); }} className={cn(field, 'min-w-0 md:max-w-[14rem]')}>
          <option value="">Every show and venue</option>
          {places.map(([p, n]) => <option key={p} value={p}>{p} ({n})</option>)}
        </select>
        <select aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)} className={field}>
          {[now, now - 1, now - 2].map((y) => <option key={y} value={String(y)}>{y}</option>)}
          <option value="">All years</option>
        </select>
        <input value={min} onChange={(e) => setMin(e.target.value)} inputMode="decimal" aria-label="Smallest price" placeholder="Over $" className={cn(field, 'min-w-0 md:w-24')} />
        <select aria-label="Order" value={big ? 'big' : 'new'} onChange={(e) => setBig(e.target.value === 'big')} className={field}>
          <option value="big">Biggest first</option>
          <option value="new">Newest first</option>
        </select>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Filter">
        {([['', 'All'], ['CASH', 'Cash'], ['TRADE', 'Trade'], ['BOTH', 'Cash + trade'], ['CHANGED', `Not saved${edits.size ? ` (${edits.size})` : ''}`]] as const).map(([v, label]) => (
          <button key={v} aria-pressed={show === v} onClick={() => { setShow(v); setLimit(STEP); }}
            className={cn('shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium', show === v ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600 hover:text-slate-800')}>{label}</button>
        ))}
      </div>

      {!data ? <LoadingSpinner /> : (
        <div className="rounded-xl border border-slate-200">
          <label className="flex cursor-pointer items-center gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
            <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={allPicked}
              onChange={() => setPicked((s) => { const n = new Set(s); list.forEach((r) => (allPicked ? n.delete(r.id) : n.add(r.id))); return n; })} />
            Select all {list.length.toLocaleString()} in this list
          </label>
          <ul className="divide-y divide-slate-200">
            {list.slice(0, limit).map((r) => {
              const e = edits.get(r.id);
              const how = e?.how ?? r.how;
              const problem = e && bad(r, e);
              const cash = e ? e.cash : r.cash === null ? '' : String(r.cash);
              return (
                <li key={r.id} className={cn('grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 px-3 py-2.5 md:flex md:items-center', picked.has(r.id) ? 'bg-amber-500/[0.09]' : e && 'bg-sky-500/[0.07]')}>
                  <input type="checkbox" aria-label={`Select ${r.name}`} className="mt-0.5 h-5 w-5 accent-brand-600 md:mt-0" checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                  <div className="flex min-w-0 items-start justify-between gap-3 md:flex-1 md:items-center" onClick={() => toggle(r.id)}>
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-sm text-slate-900 md:line-clamp-1" title={r.name}>#{r.cardId} {r.name}</p>
                      <p className="text-xs text-slate-500">{r.date}{r.where && ` · ${r.where}`}</p>
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(r.total)}</p>
                  </div>
                  <div className="col-span-2 flex flex-wrap items-center gap-2 md:w-[22rem]">
                    <div className="w-full md:w-auto"><PaidSwitch value={how} onChange={(v) => put([[r.id, { how: v, cash: v === 'BOTH' ? cash : '' }]])} /></div>
                    {how === 'BOTH' && (
                      <input value={cash} onChange={(x) => put([[r.id, { how: 'BOTH', cash: x.target.value }]])} inputMode="decimal" aria-label={`Cash part for ${r.name}`} aria-invalid={!!problem} placeholder="Cash $"
                        className={cn('w-24 rounded-lg border bg-white px-2 py-1.5 text-sm text-slate-900 placeholder-slate-400', problem ? 'border-red-400' : 'border-slate-300')} />
                    )}
                  </div>
                </li>
              );
            })}
            {list.length === 0 && <li className="py-10 text-center text-sm text-slate-500">Nothing matches. Clear a filter to see more.</li>}
          </ul>
          {list.length > limit && <button onClick={() => setLimit((n) => n + STEP * 2)} className="w-full border-t border-slate-200 py-3 text-sm font-medium text-brand-700 hover:bg-slate-50">Show more ({(list.length - limit).toLocaleString()} left)</button>}
        </div>
      )}

      {(picked.size > 0 || edits.size > 0) && (
        <div className="sticky bottom-20 z-30 rounded-xl border border-brand-600/40 bg-white px-4 py-3 shadow-2xl md:bottom-2">
          {picked.size > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-slate-800"><b>{picked.size.toLocaleString()} selected</b>, {money(rows.filter((r) => picked.has(r.id)).reduce((s, r) => s + r.total, 0))}</p>
              <PaidSwitch value={group as PaidHow} onChange={setGroup} />
              {group === 'BOTH' && <input autoFocus value={groupCash} onChange={(e) => setGroupCash(e.target.value)} inputMode="decimal" aria-label="Cash for all of them" placeholder="Cash for all of them" className={cn(field, 'w-44 py-1.5')} />}
              <Button size="sm" disabled={!group} onClick={applyGroup}>Set them</Button>
              <button onClick={() => setPicked(new Set())} className="text-sm text-slate-600 hover:text-slate-800">Clear</button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-800">
                <b>{edits.size.toLocaleString()} not saved</b>
                {wrong.length > 0 && <span className="text-red-700">, {wrong.length} need a cash amount</span>}
                {elsewhere > 0 && <>, {elsewhere} in another year (pick All years)</>}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => { setEdits(new Map()); setShow(''); }}>Throw away</Button>
                <Button size="sm" disabled={!!busy || wrong.length > 0 || elsewhere > 0} onClick={save}>{busy ?? `Save ${edits.size}`}</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
