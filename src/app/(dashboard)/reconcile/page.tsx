'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import useSWR from 'swr';
import { CheckSquare, FileUp, Square } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { collectionLabel, money, plClass } from '@/components/ledger/format';
import { api, fetcher, upload } from '@/lib/fetcher';
import type { ItemType, ReconcileItem, ReconcileSummary } from '@/lib/ledger/reconcile';
import { cn } from '@/lib/utils';
import { textMatches } from '@/lib/ledger/search';

interface RunFile { fileName: string; kind: 'collection' | 'sold'; collection: 'PC' | 'BUSINESS'; detected: { guess: string; confidence: number; score: Record<string, number> }; rowCount: number }
interface Run { id: number; status: string; createdAt: string; appliedAt: string | null; files: RunFile[]; summary: ReconcileSummary; applied: { done: Record<string, number>; skipped: number } | null; items: ReconcileItem[]; matches?: { cardId: number; label: string; how: string; cost: number; value: number | null }[] }
interface RunListItem { id: number; fileName: string; status: string; createdAt: string; appliedAt: string | null; applied: { done: Record<string, number> } | null }

const SECTIONS: { type: ItemType; title: string; help: string; actionable: boolean }[] = [
  { type: 'review', title: 'Possible duplicates', help: 'These rows are held for review. Open a saved card to check it. No extra copy will be created.', actionable: false },
  { type: 'add', title: 'New in Card Ladder', help: "Cards in your export that aren't in CardVault yet. Checked ones are added as holdings.", actionable: true },
  { type: 'reprice', title: 'Value changes', help: "Card Ladder's current value differs from CardVault's.", actionable: true },
  { type: 'markSold', title: 'Sold in Card Ladder', help: 'In your sold export and still in inventory here. Checked ones are recorded as sold at the Card Ladder price and date (as a trade when the notes mention a trade).', actionable: true },
  { type: 'createSold', title: 'Sales not in CardVault', help: 'Sold rows for cards CardVault never had. Checked ones are added as sold cards.', actionable: true },
  { type: 'conflict', title: 'PC / Business conflicts', help: 'Card Ladder has these in the other portfolio. Check the ones to move to match Card Ladder; leave the rest as they are.', actionable: true },
  { type: 'field', title: 'Other field changes', help: 'Quantity, cost, grade, cert or population differs. Filling a blank is pre-checked; overwriting something you entered is up to you.', actionable: true },
  { type: 'missing', title: 'Not in any export', help: "In inventory here but in none of the files you uploaded. They may have sold or traded outside Card Ladder: open one to record the sale, or ignore it if it's just not on Card Ladder.", actionable: false },
  { type: 'alreadyDisposed', title: 'Still on Card Ladder but sold here', help: 'You recorded these as sold or traded, but Card Ladder still lists them. Remove them on Card Ladder.', actionable: false },
];

function describe(i: ReconcileItem): { text: string; detail: string; cardId?: number } {
  switch (i.type) {
    case 'review': return { text: i.label, detail: `${i.reason} · ${i.file}`, cardId: i.cardId };
    case 'add': return { text: i.row.cardName, detail: `${collectionLabel(i.collection)} · cost ${money(i.row.costBasis)} · value ${money(i.row.currentValue)}${i.row.dateAcquired ? ` · ${i.row.dateAcquired}` : ''}` };
    case 'reprice': return { text: i.label, detail: `${money(i.from)} → ${money(i.to)}`, cardId: i.cardId };
    case 'markSold': return { text: i.label, detail: `${i.disposalType === 'TRADE' ? 'traded' : 'sold'} ${i.sold.dateSold ?? ''} for ${money(i.sold.soldPrice)}`, cardId: i.cardId };
    case 'createSold': return { text: i.sold.cardName, detail: `${collectionLabel(i.collection)} · ${i.disposalType === 'TRADE' ? 'traded' : 'sold'} ${i.sold.dateSold ?? ''} for ${money(i.sold.soldPrice)} (cost ${money(i.sold.costBasis)})` };
    case 'conflict': return { text: i.label, detail: `here: ${collectionLabel(i.from)} → Card Ladder: ${collectionLabel(i.to)}`, cardId: i.cardId };
    case 'field': return { text: i.label, detail: `${i.field}: ${i.from ?? '—'} → ${i.to ?? '—'}`, cardId: i.cardId };
    case 'missing': return { text: i.label, detail: `${collectionLabel(i.collection)} · cost ${money(i.costBasis)} · value ${money(i.currentValue)}`, cardId: i.cardId };
    case 'alreadyDisposed': return { text: i.label, detail: i.status.toLowerCase(), cardId: i.cardId };
  }
}

function ReconcilePage() {
  const params = useSearchParams();
  const router = useRouter();
  const runId = params.get('run');
  const { data: runs, mutate: refreshRuns } = useSWR<RunListItem[]>('/api/ledger/reconcile', fetcher);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ revision: string; summary: ReconcileSummary } | null>(null);
  const { data: sheet } = useSWR<{ configured: boolean; sheetUrl: string | null }>('/api/ledger/sheet-sync', fetcher);

  async function fromSheet(revision?: string) {
    setUploading(true);
    setPreview(null);
    setErr(null);
    try {
      const result = await api<{ id: number } | { revision: string; summary: ReconcileSummary }>(
        '/api/ledger/reconcile/google', 'POST', { revision });
      if ('id' in result) {
        await refreshRuns();
        router.push(`/reconcile?run=${result.id}`);
      } else setPreview(result);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read the workbook.');
    } finally {
      setUploading(false);
    }
  }

  const onDrop = async (files: File[]) => {
    if (!files.length) return;
    setPreview(null);
    setUploading(true);
    setErr(null);
    try {
      const form = new FormData();
      files.forEach((f) => form.append('files', f));
      const { id } = await upload<{ id: number }>('/api/ledger/reconcile', form);
      await refreshRuns();
      router.push(`/reconcile?run=${id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };
  const { getRootProps, getInputProps, isDragActive } = useDropzone({ onDrop, accept: { 'text/csv': ['.csv'] }, multiple: true });

  return (
    <div className="space-y-4">
      <div {...getRootProps()} className={cn('cursor-pointer rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-colors', isDragActive ? 'border-brand-600 bg-brand-50' : 'border-slate-300 bg-slate-50 hover:border-slate-400')}>
        <input {...getInputProps()} />
        {uploading ? <LoadingSpinner /> : (
          <>
            <FileUp className="mx-auto mb-2 text-slate-600" size={28} />
            <p className="text-sm text-slate-800">Drop today&apos;s Card Ladder downloads here, or tap to choose</p>
            <p className="mt-1 text-xs text-slate-600">Use one Collection and one Sold CSV per portfolio. Uploading saves price history. Inventory changes only when you apply.</p>
          </>
        )}
      </div>
      <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <summary className="cursor-pointer font-semibold text-brand-700">Preview from Google Sheets</summary>
        <ol className="my-3 list-inside list-decimal space-y-1">
          <li>{sheet?.configured && sheet.sheetUrl ? <a href={sheet.sheetUrl} target="_blank" rel="noreferrer" className="text-brand-700 underline">Open your workbook</a> : 'Open your connected workbook'}. Import each CSV as a new tab. Turn off conversion to numbers, dates and formulas.</li>
          <li>Name the tabs <b>General Collection</b> and <b>General Sold</b>. For personal cards use <b>PC Collection</b> and <b>PC Sold</b>.</li>
          <li>Keep only current exports under those names. Leave Inventory and Sales &amp; Trades alone.</li>
        </ol>
        <Button size="sm" variant="secondary" disabled={uploading} onClick={() => fromSheet()}>Preview only</Button>
        <p className="mt-1 text-xs text-slate-600">Preview saves nothing and leaves the workbook untouched.</p>
        {preview && <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
          {preview.summary.files.map(f => <p key={f.fileName}>{f.fileName} · {f.rows.toLocaleString()} rows</p>)}
          {preview.summary.duplicates.map(d => <p key={d.fileName}>Skipped duplicate {d.fileName}</p>)}
          <p>{preview.summary.matched} holdings matched · {preview.summary.counts.add} new cards · {preview.summary.counts.markSold + preview.summary.counts.createSold} sales or trades to review</p>
          <Button size="sm" disabled={uploading} onClick={() => fromSheet(preview.revision)}>Save for review</Button>
          <p className="text-xs text-slate-600">Saving adds Collection prices to history. Check the proposed changes before you apply them.</p>
        </div>}
      </details>
      {err && <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}

      {runId && !preview && <RunView key={runId} id={Number(runId)} onChanged={() => refreshRuns()} />}

      <Card title="Past reconciles" padding="none">
        <ul className="divide-y divide-slate-200 text-sm">
          {(runs ?? []).map((r) => (
            <li key={r.id}>
              <Link href={`/reconcile?run=${r.id}`} className={cn('flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50', String(r.id) === runId && 'bg-slate-50')}>
                <span className="text-slate-700">{new Date(r.createdAt).toLocaleString()}</span>
                <span className="truncate text-xs text-slate-500 max-w-md">{r.fileName}</span>
                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', r.status === 'APPLIED' ? 'bg-emerald-500/15 text-emerald-700' : r.status === 'PENDING' ? 'bg-amber-500/15 text-amber-700' : 'bg-slate-100 text-slate-600')}>
                  {r.status.toLowerCase()}{r.applied ? ` · ${Object.values(r.applied.done).reduce((a, b) => a + b, 0)} changes` : ''}
                </span>
              </Link>
            </li>
          ))}
          {(runs ?? []).length === 0 && <li className="px-4 py-4 text-slate-500">No reconciles yet.</li>}
        </ul>
      </Card>
    </div>
  );
}

function RunView({ id, onChanged }: { id: number; onChanged: () => void }) {
  const { data: run, isLoading, mutate } = useSWR<Run>(`/api/ledger/reconcile/${id}`, fetcher);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (run?.items) setChecked(new Set(run.items.filter((i) => i.defaultOn).map((i) => i.id)));
  }, [run?.items]);

  const byType = useMemo(() => {
    const m = new Map<ItemType, ReconcileItem[]>();
    for (const i of run?.items ?? []) m.set(i.type, [...(m.get(i.type) ?? []), i]);
    return m;
  }, [run?.items]);

  if (isLoading || !run) return <LoadingSpinner />;
  const active = run.files.filter(f => !run.summary.duplicates?.some(d => d.fileName === f.fileName));
  const overlap = new Set(active.map(f => f.kind + f.collection)).size !== active.length;

  const setFile = async (fileName: string, collection: string) => {
    await api(`/api/ledger/reconcile/${id}`, 'PATCH', { fileName, collection });
    await mutate();
  };
  const toggleAll = (items: ReconcileItem[], on: boolean) =>
    setChecked((s) => {
      const n = new Set(s);
      items.forEach((i) => (on ? n.add(i.id) : n.delete(i.id)));
      return n;
    });
  const actionableChecked = (run.items ?? []).filter((i) => checked.has(i.id) && SECTIONS.find((s) => s.type === i.type)?.actionable).length;

  async function apply() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ done: Record<string, number>; skipped: number }>(`/api/ledger/reconcile/${id}/apply`, 'POST', { ids: Array.from(checked) });
      setMsg(`Applied: ${Object.entries(r.done).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'}. You can undo the whole batch from the Activity page.`);
      await mutate();
      onChanged();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Apply failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card title={`Reconcile · ${new Date(run.createdAt).toLocaleString()}`} titleAction={
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', run.status === 'APPLIED' ? 'bg-emerald-500/15 text-emerald-700' : run.status === 'PENDING' ? 'bg-amber-500/15 text-amber-700' : 'bg-slate-100 text-slate-600')}>{run.status.toLowerCase()}</span>
      }>
        <div className="space-y-2">
          {run.summary.duplicates?.map(d => (
            <p key={d.fileName} className="rounded-lg bg-brand-50 p-3 text-sm text-brand-800">Skipped {d.fileName}. It has the same cards as {d.original}. Counted once.</p>
          ))}
          {active.map((f) => (
            <div key={f.fileName} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-slate-800">{f.fileName} <span className="text-xs text-slate-500">({f.kind}, {f.rowCount} rows)</span></span>
              <span className="flex items-center gap-2 text-xs text-slate-600">
                {Math.round(f.detected.confidence * 100)}% portfolio confidence
                <select disabled={run.status !== 'PENDING'} value={f.collection} onChange={(e) => setFile(f.fileName, e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900">
                  <option value="BUSINESS">Business</option>
                  <option value="PC">PC</option>
                </select>
              </span>
            </div>
          ))}
          {overlap && <p className="text-sm text-amber-800">Two different exports cover the same portfolio. Check the PC and Business choices or upload only the newest file of each type.</p>}
          {run.summary.value?.map((v) => (
            <p key={v.collection} className="text-xs text-slate-600">
              {collectionLabel(v.collection)} value: Card Ladder {money(v.cardLadder)} vs CardVault {money(v.ledger)}{' '}
              <span className={plClass(v.cardLadder - v.ledger)}>({money(v.cardLadder - v.ledger, { sign: true })})</span>
            </p>
          ))}
          <p className="text-xs text-slate-500">
            Matched {run.summary.matched} cards ({run.summary.matchedByCert} by cert #, {run.summary.matchedByKey} by name + date + cost, {run.summary.matchedByNameDate} by name + date, {run.summary.matchedByValue ?? 0} by name + cost + value).
          </p>
          {!!run.matches?.length && <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-brand-700">Find a matched card</summary>
            <input className="my-2 w-full rounded-lg border border-slate-300 p-2" type="search" placeholder="Search matched cards or #ID" value={query} onChange={e => setQuery(e.target.value)} />
            <div className="max-h-60 overflow-auto">
              {run.matches.filter(m => textMatches(query, m.label)).map(m => (
                <Link key={m.cardId} href={`/inventory/${m.cardId}`} className="block border-t border-slate-100 py-2 text-slate-800">
                  {m.label}
                  <span className="block text-xs text-slate-600">Matched by {m.how === 'cert' ? 'certificate' : m.how === 'value' ? 'name, cost and value' : m.how === 'key' ? 'name, date and cost' : 'name and date'} · cost {money(m.cost)} · value {money(m.value)}</span>
                </Link>
              ))}
            </div>
          </details>}
        </div>
      </Card>

      {run.status === 'APPLIED' && run.applied && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">
          Applied {new Date(run.appliedAt!).toLocaleString()}: {Object.entries(run.applied.done).map(([k, v]) => `${v} ${k}`).join(', ') || 'no changes'}.
        </p>
      )}
      {msg && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">{msg}</p>}

      {run.status === 'PENDING' && (
        <>
          {SECTIONS.map((s) => {
            const items = byType.get(s.type) ?? [];
            if (!items.length) return null;
            const on = items.filter((i) => checked.has(i.id)).length;
            return (
              <Card key={s.type} title={`${s.title} (${items.length})`} padding="sm" titleAction={s.actionable && (
                <div className="flex gap-1 text-xs">
                  <button onClick={() => toggleAll(items, true)} className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">All</button>
                  <button onClick={() => toggleAll(items, false)} className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100">None</button>
                </div>
              )}>
                <p className="mb-2 text-xs text-slate-600">{s.help}{s.actionable ? ` ${on} of ${items.length} selected.` : ''}</p>
                {s.type === 'reprice' && <RepriceTotal items={items.filter((i) => checked.has(i.id)) as Extract<ReconcileItem, { type: 'reprice' }>[]} />}
                <ul className="max-h-72 overflow-auto divide-y divide-slate-200 text-sm">
                  {items.map((i) => {
                    const d = describe(i);
                    const isOn = checked.has(i.id);
                    return (
                      <li key={i.id} className="flex items-start gap-2 py-1.5">
                        {s.actionable ? (
                          <button onClick={() => toggleAll([i], !isOn)} className="mt-0.5 text-slate-600">{isOn ? <CheckSquare size={16} className="text-brand-700" /> : <Square size={16} />}</button>
                        ) : <span className="w-4" />}
                        <div className="min-w-0 flex-1">
                          {d.cardId ? <Link href={`/inventory/${d.cardId}`} className="text-slate-800 hover:text-brand-700">{d.text}</Link> : <span className="text-slate-800">{d.text}</span>}
                          <p className="text-xs text-slate-500">{d.detail}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
          {run.items.length === 0 && <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">Everything matches. Nothing to change.</p>}

          <div className="sticky bottom-20 md:bottom-4 z-30 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
            <span className="mr-auto text-sm text-slate-700">{actionableChecked} change(s) selected</span>
            <Button variant="ghost" size="sm" onClick={async () => { await api(`/api/ledger/reconcile/${id}/discard`); await mutate(); onChanged(); }}>Discard</Button>
            <Button size="sm" loading={busy} disabled={overlap || actionableChecked === 0} onClick={apply}>Apply {actionableChecked}</Button>
          </div>
        </>
      )}
    </div>
  );
}

function RepriceTotal({ items }: { items: Extract<ReconcileItem, { type: 'reprice' }>[] }) {
  const delta = items.reduce((s, i) => s + i.to - (i.from ?? 0), 0);
  return <p className="mb-2 text-xs text-slate-600">Selected value change: <span className={plClass(delta)}>{money(delta, { sign: true })}</span></p>;
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingSpinner fullPage />}>
      <ReconcilePage />
    </Suspense>
  );
}
