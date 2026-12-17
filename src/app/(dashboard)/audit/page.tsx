'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Wrench, XCircle } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { api, fetcher } from '@/lib/fetcher';
import type { AuditCheck } from '@/lib/ledger/audit';
import { cn } from '@/lib/utils';

const SEV = {
  error: { icon: XCircle, cls: 'text-red-700' },
  warning: { icon: AlertTriangle, cls: 'text-amber-700' },
  info: { icon: Info, cls: 'text-sky-700' },
};

export default function AuditPage() {
  const { data, isLoading, mutate } = useSWR<{ checks: AuditCheck[]; lastReconcile: { id: number; createdAt: string; status: string } | null }>('/api/ledger/audit', fetcher);
  const [open, setOpen] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  if (isLoading || !data) return <LoadingSpinner fullPage />;
  const issues = data.checks.filter((c) => c.items.length > 0);

  async function fix(c: AuditCheck) {
    setFixing(c.key);
    setMsg(null);
    try {
      const r = await api<{ fixed: number }>('/api/ledger/audit/fix', 'POST', { key: c.key, ids: c.items.map((i) => i.id) });
      setMsg(`Fixed ${r.fixed} row(s). Undo from the Activity page if needed.`);
      await mutate();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Fix failed');
    } finally {
      setFixing(null);
    }
  }

  return (
    <div className="space-y-4 max-w-4xl">
      <p className="text-sm text-slate-600">
        Read-only integrity checks (card_pl&apos;s /audit plus a few more). Nothing changes unless you press Fix.
        {data.lastReconcile && <> Last Card Ladder reconcile: <Link className="text-brand-700 hover:underline" href={`/reconcile?run=${data.lastReconcile.id}`}>{new Date(data.lastReconcile.createdAt).toLocaleDateString()} ({data.lastReconcile.status.toLowerCase()})</Link>.</>}
      </p>
      {msg && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">{msg}</p>}
      {issues.length === 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-emerald-700"><CheckCircle2 size={18} /> No issues found.</div>
      )}
      <div className="space-y-2">
        {data.checks.map((c) => {
          const S = SEV[c.severity];
          const isOpen = open === c.key;
          return (
            <div key={c.key} className={cn('rounded-xl border bg-slate-50', c.items.length ? 'border-slate-200' : 'border-slate-200 opacity-60')}>
              <button disabled={!c.items.length} onClick={() => setOpen(isOpen ? null : c.key)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                {c.items.length ? <S.icon size={18} className={S.cls} /> : <CheckCircle2 size={18} className="text-emerald-700" />}
                <span className="flex-1 text-sm text-slate-800">{c.title}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums text-slate-800">{c.items.length}</span>
                {c.items.length > 0 && <ChevronDown size={16} className={cn('text-slate-500 transition-transform', isOpen && 'rotate-180')} />}
              </button>
              {isOpen && (
                <div className="border-t border-slate-200 px-4 py-3 space-y-3">
                  <p className="text-xs text-slate-600">{c.help}</p>
                  {c.fix && <Button size="sm" variant="secondary" loading={fixing === c.key} onClick={() => fix(c)}><Wrench size={14} /> Fix all {c.items.length}</Button>}
                  <ul className="max-h-80 overflow-auto space-y-1 text-sm">
                    {c.items.map((i) => (
                      <li key={`${i.kind}-${i.id}`} className="flex justify-between gap-3">
                        <Link href={`/inventory/${i.cardId}`} className="truncate text-slate-800 hover:text-brand-700">{i.label}</Link>
                        <span className="shrink-0 text-xs text-slate-500">{i.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
