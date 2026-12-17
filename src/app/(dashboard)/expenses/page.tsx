'use client';

import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { Plus, Trash2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import EditableCell from '@/components/ledger/EditableCell';
import { ExpenseDialog } from '@/components/ledger/ActionDialogs';
import { money, num, toNumberOrNull, ymd } from '@/components/ledger/format';
import { api, fetcher } from '@/lib/fetcher';

interface ApiExpense { id: number; date: string; category: string; description: string | null; amount: string; paymentMethod: string | null; show: { name: string } | null }

export default function ExpensesPage() {
  const { data, isLoading, mutate } = useSWR<ApiExpense[]>('/api/ledger/expenses', fetcher);
  const [adding, setAdding] = useState(false);
  const byYear = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of data ?? []) m.set(e.date.slice(0, 4), (m.get(e.date.slice(0, 4)) ?? 0) + (num(e.amount) ?? 0));
    return Array.from(m.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [data]);

  const patch = async (id: number, body: Record<string, unknown>) => {
    await api(`/api/ledger/expenses/${id}`, 'PATCH', body);
    await mutate();
  };

  if (isLoading) return <LoadingSpinner fullPage />;
  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-3 text-sm text-slate-600">
          {byYear.map(([y, t]) => <span key={y}>{y}: <b className="text-slate-800">{money(t)}</b></span>)}
        </div>
        <Button size="sm" onClick={() => setAdding(true)}><Plus size={14} /> Add expense</Button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-white text-left text-xs uppercase tracking-wide text-slate-600">
            <tr><th className="px-3 py-2">Date</th><th className="px-2 py-2">Description</th><th className="px-2 py-2">Category</th><th className="px-2 py-2">Paid via</th><th className="px-2 py-2 text-right">Amount</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {(data ?? []).map((e) => (
              <tr key={e.id} className="align-top">
                <td className="px-3 py-2 w-28"><EditableCell value={ymd(e.date)} type="date" onSave={(s) => patch(e.id, { date: s })} /></td>
                <td className="px-2 py-2"><EditableCell value={e.description ?? ''} onSave={(s) => patch(e.id, { description: s || null })} />{e.show && <span className="text-xs text-slate-500">{e.show.name}</span>}</td>
                <td className="px-2 py-2 w-32"><EditableCell value={e.category} onSave={(s) => patch(e.id, { category: s || 'supplies' })} /></td>
                <td className="px-2 py-2 w-28"><EditableCell value={e.paymentMethod ?? ''} onSave={(s) => patch(e.id, { paymentMethod: s || null })} /></td>
                <td className="px-2 py-2 w-28 text-right tabular-nums"><EditableCell value={String(num(e.amount))} display={money(e.amount)} type="number" className="text-right" onSave={(s) => patch(e.id, { amount: toNumberOrNull(s) ?? 0 })} /></td>
                <td className="px-2 py-2 w-10">
                  <button title="Delete" onClick={async () => { if (window.confirm('Delete this expense? You can undo it from Activity.')) { await api(`/api/ledger/expenses/${e.id}`, 'DELETE'); mutate(); } }} className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-red-700"><Trash2 size={14} /></button>
                </td>
              </tr>
            ))}
            {(data ?? []).length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No expenses yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {adding && <ExpenseDialog open onClose={() => setAdding(false)} onDone={() => mutate()} />}
    </div>
  );
}
