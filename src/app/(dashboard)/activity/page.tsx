'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWRInfinite from 'swr/infinite';
import { Undo2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { api, fetcher } from '@/lib/fetcher';
import { cn } from '@/lib/utils';

interface Row { id: number; entity: string; entityId: number; action: string; source: string; summary: string; batchId: string | null; undoneAt: string | null; createdAt: string }
interface PageData { rows: Row[]; next: number | null }

const SOURCES = ['', 'web', 'sheet', 'discord', 'reconcile', 'service', 'import'];

export default function ActivityPage() {
  const [source, setSource] = useState('');
  const getKey = (i: number, prev: PageData | null) => {
    if (prev && !prev.next) return null;
    const qs = new URLSearchParams({ ...(source && { source }), ...(i > 0 && prev?.next ? { before: String(prev.next) } : {}) });
    return `/api/ledger/activity?${qs}`;
  };
  const { data, size, setSize, isLoading, mutate } = useSWRInfinite<PageData>(getKey, fetcher);
  const [err, setErr] = useState<string | null>(null);
  const rows = (data ?? []).flatMap((p) => p.rows);

  // One action can write several rows (a trade = sale + card update + new card); show it once.
  const grouped: Row[][] = [];
  for (const r of rows) {
    const last = grouped[grouped.length - 1];
    if (last && r.batchId && last[0].batchId === r.batchId) last.push(r);
    else grouped.push([r]);
  }

  async function undo(id: number) {
    setErr(null);
    try {
      await api(`/api/ledger/activity/${id}/undo`);
      await mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Undo failed');
    }
  }

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap gap-1.5">
        {SOURCES.map((s) => (
          <button key={s} onClick={() => setSource(s)} className={cn('rounded-full px-3 py-1 text-xs', source === s ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600')}>{s || 'all'}</button>
        ))}
      </div>
      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}
      {isLoading ? <LoadingSpinner /> : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {grouped.map((g) => {
            const head = g[0];
            const undoable = !head.undoneAt && head.action !== 'undo' && head.source !== 'import';
            return (
              <li key={head.id} className={cn('flex items-start justify-between gap-3 px-4 py-3', head.undoneAt && 'opacity-50')}>
                <div className="min-w-0">
                  <p className={cn('text-sm text-slate-800', head.undoneAt && 'line-through')}>{head.summary}</p>
                  {g.length > 1 && <p className="text-xs text-slate-500">{g.slice(1, 4).map((x) => x.summary).join(' · ')}{g.length > 4 ? ` · +${g.length - 4} more` : ''}</p>}
                  <p className="text-xs text-slate-500">
                    {new Date(head.createdAt).toLocaleString()} · {head.source}
                    {head.entity === 'InventoryCard' && <> · <Link href={`/inventory/${head.entityId}`} className="hover:text-brand-700">card #{head.entityId}</Link></>}
                  </p>
                </div>
                {undoable && <button onClick={() => undo(head.id)} className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900"><Undo2 size={12} /> Undo</button>}
              </li>
            );
          })}
          {grouped.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">No activity yet.</li>}
        </ul>
      )}
      {data && data[data.length - 1]?.next && <div className="text-center"><Button variant="ghost" size="sm" onClick={() => setSize(size + 1)}>Load more</Button></div>}
    </div>
  );
}
