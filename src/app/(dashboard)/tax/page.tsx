'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import useSWR from 'swr';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { money, plClass } from '@/components/ledger/format';
import { fetcher } from '@/lib/fetcher';
import type { QuarterTax, TaxBucket, TaxedSale } from '@/lib/ledger/tax';
import { cn } from '@/lib/utils';

interface TaxResponse {
  quarter: Omit<QuarterTax, 'sales'> & { sales: (TaxedSale & { cardName: string; venue: string | null; show: string | null })[] };
  quarters: { year: number; quarter: number; owed: number }[];
  netTaxableByShow: { rows: { showId: number; show: string; sold: number; bought: number; trades: number; net: number }[]; combined: number; taxable: number; rate: number; tax: number };
  incomeTax: { year: string; rate: number; salesPl: number; tradesPl: number; realizedPl: number; expenses: number; taxableIncome: number; setAside: number };
}

const BUCKET: Record<TaxBucket, { label: string; cls: string }> = {
  OWED_RECORDED: { label: 'Owed: recorded', cls: 'bg-red-500/15 text-red-700' },
  OWED_ESTIMATED: { label: 'Owed: estimated', cls: 'bg-amber-500/15 text-amber-700' },
  PLATFORM: { label: 'Platform remits', cls: 'bg-sky-500/15 text-sky-700' },
  OTHER: { label: 'Not owed', cls: 'bg-slate-100 text-slate-700' },
};

function TaxPage() {
  const params = useSearchParams();
  const now = new Date();
  const [year, setYear] = useState(Number(params.get('year')) || now.getFullYear());
  const [quarter, setQuarter] = useState(Number(params.get('quarter')) || Math.floor(now.getMonth() / 3) + 1);
  const [rate, setRate] = useState('6.625');
  const [incomeRate, setIncomeRate] = useState('25');
  const [bucket, setBucket] = useState<TaxBucket | ''>('');

  const { data, isLoading } = useSWR<TaxResponse>(`/api/ledger/tax?year=${year}&quarter=${quarter}&rate=${rate}&incomeRate=${incomeRate}`, fetcher, { keepPreviousData: true });
  if (isLoading && !data) return <LoadingSpinner fullPage />;
  if (!data) return null;
  const q = data.quarter;
  const sales = q.sales.filter((s) => !bucket || s.bucket === bucket);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 leading-relaxed">
        These are your rules from card_pl: only <b className="text-slate-800">cash sales at a known show</b> count toward what you owe.
        eBay/Whatnot/CollX/Veriswap sales are remitted by the platform, PC sales and non-show sales aren&apos;t counted, and trades are excluded.
        Where a show sale has no tax recorded it&apos;s <b className="text-slate-800">estimated</b> at your rate. Not tax advice.
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1.5">
          {data.quarters.map((x) => {
            const active = x.year === year && x.quarter === quarter;
            return (
              <button key={`${x.year}-${x.quarter}`} onClick={() => { setYear(x.year); setQuarter(x.quarter); }}
                className={cn('rounded-xl border px-3 py-1.5 text-sm', active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 bg-slate-50 text-slate-700')}>
                Q{x.quarter} {x.year} <span className="text-xs text-slate-600">{money(x.owed)}</span>
              </button>
            );
          })}
        </div>
        <label className="text-xs text-slate-600">Sales tax rate %
          <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className="ml-2 w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm text-slate-900" />
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label={`You owe · Q${q.quarter} ${q.year}`} value={money(q.owed)} cls="text-amber-700" sub={`${q.owedSaleCount} show sale(s) · ${q.start} to ${q.end}`} />
        <Kpi label="Recorded / estimated" value={`${money(q.owedRecorded)} / ${money(q.owedEstimated)}`} sub={q.estimatedSaleCount ? `${q.estimatedSaleCount} sale(s) estimated on ${money(q.estimatedProceeds)}` : 'all recorded'} />
        <Kpi label="Platform-remitted" value={`${q.platformSaleCount} sales`} sub={`${money(q.platformTax)} tax, not yours to pay`} />
        <Kpi label="Not counted" value={`${q.otherSaleCount} sales`} sub={`${money(q.otherProceeds)} · ${q.tradeCount} trade(s) excluded`} />
      </div>

      <Card title="Sales this quarter" titleAction={
        <select value={bucket} onChange={(e) => setBucket(e.target.value as TaxBucket | '')} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800">
          <option value="">All ({q.sales.length})</option>
          {(Object.keys(BUCKET) as TaxBucket[]).map((b) => <option key={b} value={b}>{BUCKET[b].label} ({q.sales.filter((s) => s.bucket === b).length})</option>)}
        </select>
      } padding="none">
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-600">
              <tr><th className="px-4 py-2">Date</th><th className="px-2 py-2">Card</th><th className="px-2 py-2">Show / venue</th><th className="px-2 py-2 text-right">Proceeds</th><th className="px-2 py-2">Treatment</th><th className="px-4 py-2 text-right">Tax</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {sales.map((s) => (
                <tr key={s.disposalId}>
                  <td className="px-4 py-2 tabular-nums text-slate-600">{s.date}</td>
                  <td className="px-2 py-2 max-w-xs truncate"><Link href={`/inventory/${s.cardId}`} className="text-slate-800 hover:text-brand-700">#{s.cardId} {s.cardName}</Link></td>
                  <td className="px-2 py-2 text-slate-600">{s.show ?? s.venue ?? '—'}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{money(s.proceeds)}</td>
                  <td className="px-2 py-2"><span title={s.reason} className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', BUCKET[s.bucket].cls)}>{BUCKET[s.bucket].label}</span></td>
                  <td className="px-4 py-2 text-right tabular-nums">{s.bucket === 'OTHER' ? '—' : money(s.tax)}</td>
                </tr>
              ))}
              {sales.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No sales.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2 text-xs text-slate-500">Wrong show or remitter on a sale? Fix it on the Sales & Trades page; the totals update immediately.</p>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title="Net taxable by show" className="lg:col-span-2" padding="none">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-600"><tr><th className="px-4 py-2">Show</th><th className="px-2 py-2 text-right">Sold</th><th className="px-2 py-2 text-right">Bought</th><th className="px-2 py-2 text-right">Trades</th><th className="px-4 py-2 text-right">Net</th></tr></thead>
            <tbody className="divide-y divide-slate-200">
              {data.netTaxableByShow.rows.map((r) => (
                <tr key={r.showId}><td className="px-4 py-2 text-slate-700">{r.show}</td><td className="px-2 py-2 text-right tabular-nums">{money(r.sold)}</td><td className="px-2 py-2 text-right tabular-nums">{money(r.bought)}</td><td className="px-2 py-2 text-right text-slate-500">{r.trades}</td><td className={cn('px-4 py-2 text-right tabular-nums', plClass(r.net))}>{money(r.net, { sign: true })}</td></tr>
              ))}
            </tbody>
            <tfoot className="border-t border-slate-200 text-slate-800">
              <tr><td className="px-4 py-2 font-semibold">Combined (floored at $0 once)</td><td colSpan={3} /><td className="px-4 py-2 text-right tabular-nums font-semibold">{money(data.netTaxableByShow.taxable)}</td></tr>
              <tr><td className="px-4 pb-3 text-slate-600">Tax at {data.netTaxableByShow.rate}%</td><td colSpan={3} /><td className="px-4 pb-3 text-right tabular-nums font-semibold text-amber-700">{money(data.netTaxableByShow.tax)}</td></tr>
            </tfoot>
          </table>
        </Card>
        <Card title={`Income tax set-aside · ${data.incomeTax.year}`}>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-slate-600">Realized from sales</dt><dd className={plClass(data.incomeTax.salesPl)}>{money(data.incomeTax.salesPl, { sign: true })}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600">Realized from trades</dt><dd className={plClass(data.incomeTax.tradesPl)}>{money(data.incomeTax.tradesPl, { sign: true })}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Total realized</dt><dd className={plClass(data.incomeTax.realizedPl)}>{money(data.incomeTax.realizedPl, { sign: true })}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600">Expenses</dt><dd>−{money(data.incomeTax.expenses)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-2"><dt className="text-slate-600">Estimated taxable</dt><dd>{money(data.incomeTax.taxableIncome)}</dd></div>
            <div className="flex items-center justify-between"><dt className="text-slate-600">Rate %</dt><dd><input value={incomeRate} onChange={(e) => setIncomeRate(e.target.value)} inputMode="decimal" className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-right text-sm" /></dd></div>
            <div className="flex justify-between text-base"><dt className="font-semibold text-slate-800">Set aside</dt><dd className="font-bold text-amber-700">{money(data.incomeTax.setAside)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-slate-600">This annual estimate includes PC and Business. The show sales tax estimate skips trades, even with cash. Review mixed deals with your tax preparer. Other income, deductions and tax brackets can change what you owe.</p>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, cls }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-slate-600">{label}</p>
      <p className={cn('mt-1 text-lg font-bold tabular-nums text-slate-900', cls)}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingSpinner fullPage />}>
      <TaxPage />
    </Suspense>
  );
}
