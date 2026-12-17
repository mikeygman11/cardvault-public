'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, Sheet } from 'lucide-react';
import { api, fetcher } from '@/lib/fetcher';
import { cn } from '@/lib/utils';

interface SyncResult {
  status: 'ok' | 'skipped' | 'error';
  message: string;
  at: string;
  pulled?: { applied: string[]; added: string[]; rejected: string[]; conflicts: { id: number; header: string; sheet: string; app: string }[] };
}
interface Status {
  configured: boolean;
  problems: string[];
  sheetUrl: string | null;
  lastSyncedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastResult: SyncResult | null;
}

const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

const STALE_MS = 3 * 3_600_000;

/**
 * Google Sheet sync status + "Sync now". `onSynced` refreshes page data when Sheet edits were pulled in.
 * Opening a page that shows this also syncs when the last try is over 3 hours old, so the Sheet
 * keeps up even if the nightly job or the Sheet's own trigger isn't set up.
 */
export default function SheetSyncChip({ onSynced }: { onSynced?: () => void }) {
  const { data, mutate } = useSWR<Status>('/api/ledger/sheet-sync', fetcher, { refreshInterval: 60_000 });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const caughtUp = useRef(false);
  useEffect(() => {
    if (!data?.configured || caughtUp.current) return;
    const tried = data.lastResult?.at ?? data.lastSyncedAt;
    if (tried && Date.now() - new Date(tried).getTime() < STALE_MS) return;
    caughtUp.current = true;
    void syncNow(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, [data]);

  if (!data) return null;
  const last = data.lastResult;
  const failing = !data.configured || data.lastStatus === 'error';
  const pulled = last?.pulled;
  const pulledCount = (pulled?.applied.length ?? 0) + (pulled?.added.length ?? 0);
  const needsAttention = (pulled?.rejected.length ?? 0) + (pulled?.conflicts.length ?? 0) > 0;

  async function syncNow(show = true) {
    setBusy(true);
    try {
      const r = await api<{ result: SyncResult; status: Status }>('/api/ledger/sheet-sync', 'POST');
      await mutate(r.status, { revalidate: false });
      if ((r.result.pulled?.applied.length ?? 0) + (r.result.pulled?.added.length ?? 0) > 0) onSynced?.();
      if (show) setOpen(true);
    } catch {
      if (show) setOpen(true);
      void mutate();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <div className={cn('inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs', failing ? 'border-red-500/40 bg-red-500/10 text-red-800' : needsAttention ? 'border-amber-500/40 bg-amber-500/10 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-700')}>
        <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5">
          {failing ? <AlertTriangle size={14} /> : <Sheet size={14} className="text-emerald-700" />}
          <span>
            {!data.configured ? 'Sheet not set up' : data.lastStatus === 'error' ? 'Sheet sync failing' : data.lastSyncedAt ? `Sheet synced ${ago(data.lastSyncedAt)}` : 'Sheet never synced'}
            {pulledCount > 0 && !failing && ` · ${pulledCount} from Sheet`}
          </span>
        </button>
        {data.configured && (
          <button onClick={() => syncNow()} disabled={busy} title="Pull edits from the Sheet, then rewrite it" className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-slate-100">
            <RefreshCw size={12} className={cn(busy && 'animate-spin')} /> Sync now
          </button>
        )}
      </div>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[min(28rem,90vw)] rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-xl space-y-2">
          {data.problems.map((p) => <p key={p} className="text-red-700">{p}</p>)}
          {data.lastStatus === 'error' && data.lastError && <p className="text-red-700">{data.lastError}</p>}
          {last && last.status !== 'error' && <p className="flex gap-1.5"><CheckCircle2 size={14} className="shrink-0 text-emerald-700" /> {last.message}</p>}
          {pulled?.applied.length ? <Section title="Applied from the Sheet" items={pulled.applied} /> : null}
          {pulled?.added.length ? <Section title="Added from the Sheet" items={pulled.added} /> : null}
          {pulled?.rejected.length ? <Section title="Rejected (the Sheet was reset to the app's value)" items={pulled.rejected} warn /> : null}
          {pulled?.conflicts.length ? (
            <Section title="Changed in both places (app value kept)" items={pulled.conflicts.map((c) => `#${c.id} ${c.header}: Sheet "${c.sheet}", app "${c.app}"`)} warn />
          ) : null}
          <p className="text-slate-500">
            Edit any column except Card #, Sale # and the ones marked (auto). Add a card with a row that has a blank Card #; record a sale with a blank Sale # and the Card #. Deleting rows in the Sheet doesn&apos;t delete anything.
          </p>
          {data.sheetUrl && (
            <a href={data.sheetUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">Open the Sheet <ExternalLink size={12} /></a>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, items, warn }: { title: string; items: string[]; warn?: boolean }) {
  return (
    <div>
      <p className={cn('font-semibold', warn ? 'text-amber-700' : 'text-slate-800')}>{title}</p>
      <ul className="mt-1 max-h-32 overflow-auto space-y-0.5 text-slate-600">{items.map((i) => <li key={i}>• {i}</li>)}</ul>
    </div>
  );
}
