'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import useSWR from 'swr';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Card from '@/components/ui/Card';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Modal from '@/components/ui/Modal';
import { money, plClass } from '@/components/ledger/format';
import { fetcher } from '@/lib/fetcher';
import type { GroupRow, MonthDetail, MonthRow, NetSpend, PlSummary } from '@/lib/ledger/metrics';
import type { CashView } from '@/lib/ledger/tradeBook';
import Link from 'next/link';
import { cn } from '@/lib/utils';

interface Metrics {
  years: string[];
  summary: PlSummary;
  cashView: CashView;
  netSpend: NetSpend;
  tradesLoggedAsBuys: number;
  byMonth: MonthRow[];
  byShow: GroupRow[];
  byCategory: GroupRow[];
  byPaymentMethod: GroupRow[];
  byCollection: GroupRow[];
  cumulative: { date: string; pl: number; cumulative: number }[];
  holdingsByCategory: { category: string; n: number; basis: number; value: number }[];
  snapshots: { date: string; collection: string; marketValue: number; costBasis: number }[];
  monthDetail: MonthDetail | null;
}

// Fixed order, checked for colour-blind separation on white.
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const axis = { tick: { fill: '#64748b', fontSize: 11 }, axisLine: false, tickLine: false } as const;
const short = (n: number) => (Math.abs(n) >= 1000 ? `$${(n / 1000).toFixed(1)}k` : `$${Math.round(n)}`);

function Tip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color?: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-300 bg-white p-3 text-xs shadow-md">
      <p className="mb-1 text-slate-600">{label}</p>
      {payload.map((p) => <p key={p.name} className="text-slate-900">{p.name}: {money(p.value)}</p>)}
    </div>
  );
}

function PnlPage() {
  const params = useSearchParams();
  const [year, setYear] = useState(params.get('year') ?? String(new Date().getFullYear()));
  const [collection, setCollection] = useState(params.get('collection') ?? '');
  const [month, setMonth] = useState<string | null>(null);

  const qs = new URLSearchParams({ ...(year && { year }), ...(collection && { collection }) });
  const { data: m, isLoading } = useSWR<Metrics>(`/api/ledger/metrics?${qs}`, fetcher);
  const { data: detail } = useSWR<Metrics>(month ? `/api/ledger/metrics?${qs}&month=${month}` : null, fetcher);

  if (isLoading || !m) return <LoadingSpinner fullPage />;
  const s = m.summary;

  const snapByDate = new Map<string, { date: string; PC?: number; BUSINESS?: number }>();
  for (const x of m.snapshots) {
    const e = snapByDate.get(x.date) ?? { date: x.date };
    e[x.collection as 'PC' | 'BUSINESS'] = x.marketValue;
    snapByDate.set(x.date, e);
  }
  const snapshots = Array.from(snapByDate.values());

  // A donut with 15 slivers (Disney, StarWars, ...) is unreadable: top 6 + Other.
  const top = m.holdingsByCategory.slice(0, 6);
  const rest = m.holdingsByCategory.slice(6);
  const pieData = rest.length
    ? [...top, { category: `Other (${rest.length})`, n: rest.reduce((a, r) => a + r.n, 0), basis: rest.reduce((a, r) => a + r.basis, 0), value: rest.reduce((a, r) => a + r.value, 0) }]
    : top;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
          <option value="">All time</option>
          {Array.from(new Set([String(new Date().getFullYear()), ...m.years])).map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-sm">
          {[['', 'All'], ['BUSINESS', 'Business'], ['PC', 'PC']].map(([v, l]) => (
            <button key={v} onClick={() => setCollection(v)} className={cn('rounded-lg px-3 py-1.5 font-medium', collection === v ? 'bg-brand-600 text-white' : 'text-slate-600')}>{l}</button>
          ))}
        </div>
        {collection === 'PC' && <span className="text-xs text-slate-500">Expenses are business costs and are left out of PC.</span>}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Realized P&L" value={money(s.realizedPl, { sign: true })} cls={plClass(s.realizedPl)} sub={`${s.sales.n} sales · ${s.trades.n} trades`} />
        <Kpi label="After expenses" value={money(s.netAfterExpenses, { sign: true })} cls={plClass(s.netAfterExpenses)} sub={`expenses ${money(s.expenses)}`} />
        <Kpi label="Realized from sales" value={money(s.sales.pl, { sign: true })} cls={plClass(s.sales.pl)} sub={`${money(s.sales.proceeds)} in sales`} />
        <Kpi label="Realized from trades" value={money(s.trades.pl, { sign: true })} cls={plClass(s.trades.pl)} sub={`${money(s.trades.proceeds)} in trade value`} />
        <Kpi label="Purchases" value={money(s.purchases.basis)} sub={`${s.purchases.n} cards`} />
        <Kpi label="Net cash tied up" value={money(m.netSpend.net - m.tradesLoggedAsBuys)} sub="bought + expenses − cash back, trades left out" />
        <Kpi label="Holdings value" value={money(s.holdings.value)} sub={`${s.holdings.n} cards · cost ${money(s.holdings.basis)}`} />
        <Kpi label="Unrealized" value={money(s.holdings.unrealized, { sign: true })} cls={plClass(s.holdings.unrealized)} sub={s.holdings.unvaluedBasis ? `${money(s.holdings.unvaluedBasis)} cost has no value` : 'all holdings valued'} />
      </div>

      <RealizedSplit tax={{ realized: s.realizedPl, unrealized: s.holdings.unrealized }} cash={m.cashView} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title="P&L by month" className="lg:col-span-2">
          <p className="mb-2 text-xs text-slate-500">Click a month for detail</p>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={m.byMonth} onClick={(e: { activeLabel?: string }) => e?.activeLabel && setMonth(e.activeLabel)}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="month" {...axis} />
              <YAxis tickFormatter={short} {...axis} width={50} />
              <Tooltip content={<Tip />} cursor={{ fill: '#f1f5f9' }} />
              <Bar dataKey="pl" name="Realized P&L" radius={[4, 4, 0, 0]} className="cursor-pointer">
                {m.byMonth.map((r) => <Cell key={r.month} fill={r.pl >= 0 ? '#059669' : '#dc2626'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
        <Card title="Holdings by category (cost)">
          <ResponsiveContainer width="100%" height={180}>
            <PieChart>
              <Pie data={pieData} dataKey="basis" nameKey="category" innerRadius={45} outerRadius={80} paddingAngle={2}>
                {pieData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip formatter={(v: number) => money(v)} contentStyle={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
          <ul className="mt-2 space-y-1 text-xs">
            {pieData.map((c, i) => (
              <li key={c.category} className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} />
                <span className="flex-1 truncate text-slate-700">{c.category}</span>
                <span className="tabular-nums text-slate-500">{c.n}</span>
                <span className="w-20 text-right tabular-nums text-slate-700">{money(c.basis)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Cumulative realized P&L" className="lg:col-span-2">
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={m.cumulative}>
              <defs>
                <linearGradient id="cum" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#257de0" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#257de0" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="date" {...axis} minTickGap={40} />
              <YAxis tickFormatter={short} {...axis} width={50} />
              <Tooltip content={<Tip />} />
              <Area type="monotone" dataKey="cumulative" name="Cumulative" stroke="#257de0" fill="url(#cum)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="P&L by show">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={m.byShow.slice(0, 10)} layout="vertical" margin={{ left: 10 }}>
              <XAxis type="number" tickFormatter={short} {...axis} />
              <YAxis type="category" dataKey="key" width={110} {...axis} />
              <Tooltip content={<Tip />} cursor={{ fill: '#f1f5f9' }} />
              <Bar dataKey="pl" name="P&L" radius={[0, 4, 4, 0]}>
                {m.byShow.slice(0, 10).map((r) => <Cell key={r.key} fill={r.pl >= 0 ? '#059669' : '#dc2626'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {snapshots.length > 1 && (
        <Card title="Collection value over time">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={snapshots}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="date" {...axis} minTickGap={40} />
              <YAxis tickFormatter={short} {...axis} width={50} />
              <Tooltip content={<Tip />} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {collection !== 'PC' && <Line type="monotone" dataKey="BUSINESS" name="Business" stroke="#257de0" dot={false} strokeWidth={2} />}
              {collection !== 'BUSINESS' && <Line type="monotone" dataKey="PC" name="PC" stroke="#f47230" dot={false} strokeWidth={2} />}
            </LineChart>
          </ResponsiveContainer>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Breakdown title="By category" rows={m.byCategory} />
        <Breakdown title="By payment method" rows={m.byPaymentMethod} />
        <Breakdown title="PC vs Business" rows={m.byCollection.map((r) => ({ ...r, key: r.key === 'PC' ? 'PC' : 'Business' }))} />
      </div>

      <Modal isOpen={!!month} onClose={() => setMonth(null)} title={month ?? ''} size="md">
        {!detail?.monthDetail ? <LoadingSpinner /> : (
          <dl className="space-y-2 text-sm">
            <Row k="Cash sales" v={`${detail.monthDetail.sales.n} · ${money(detail.monthDetail.sales.proceeds)}`} pl={detail.monthDetail.sales.pl} />
            <Row k="Trades" v={`${detail.monthDetail.trades.n} · ${money(detail.monthDetail.trades.proceeds)}`} pl={detail.monthDetail.trades.pl} />
            <Row k="Purchases" v={`${detail.monthDetail.purchases.n} · ${money(detail.monthDetail.purchases.basis)}`} />
            <Row k="Expenses" v={money(detail.monthDetail.expenses)} />
            <div className="border-t border-slate-200 pt-2" />
            <Row k="Realized P&L" v="" pl={detail.monthDetail.realizedPl} />
            <Row k="Net cash flow" v="" pl={detail.monthDetail.netCash} />
            <p className="pt-1 text-xs text-slate-500">Net cash flow counts trade FMV as proceeds, matching card_pl.</p>
          </dl>
        )}
      </Modal>
    </div>
  );
}

function RealizedSplit({ tax, cash }: { tax: { realized: number; unrealized: number }; cash: CashView }) {
  return (
    <Card title="Realized vs unrealized">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">Tax view</p>
          <p className="mt-1 text-xs text-slate-600">The income estimate includes trade value minus cost on the trade date. A deal with cards and cash counts once under trades. The show sales tax estimate skips trades.</p>
          <dl className="mt-2 space-y-1">
            <div className="flex justify-between"><dt className="text-slate-600">Realized</dt><dd className={cn('font-semibold tabular-nums', plClass(tax.realized))}>{money(tax.realized, { sign: true })}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600">Unrealized</dt><dd className={cn('tabular-nums', plClass(tax.unrealized))}>{money(tax.unrealized, { sign: true })}</dd></div>
          </dl>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-600">Cash view</p>
          <p className="mt-1 text-xs text-slate-500">A trade isn&apos;t profit until you sell what you got. Cards from trades you still hold are unrealized.</p>
          <dl className="mt-2 space-y-1">
            <div className="flex justify-between"><dt className="text-slate-600">Realized</dt><dd className={cn('font-semibold tabular-nums', plClass(cash.realized))}>{money(cash.realized, { sign: true })}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-600">Unrealized</dt><dd className={cn('tabular-nums', plClass(cash.unrealized))}>{money(cash.unrealized, { sign: true })}</dd></div>
          </dl>
          {cash.deferredTradeGain !== 0 && <p className="mt-2 text-xs text-slate-500">{money(cash.deferredTradeGain, { sign: true })} of trade gain moves from realized to the cards you received.</p>}
          {cash.unlinkedTrades > 0 && <p className="mt-1 text-xs text-amber-700">{cash.unlinkedTrades} trade(s) aren&apos;t linked to what you received yet, so they still count the tax way. <Link href="/trades?filter=unlinked" className="underline">Link them</Link></p>}
        </div>
      </div>
    </Card>
  );
}

function Row({ k, v, pl }: { k: string; v: string; pl?: number }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-600">{k}</dt>
      <dd className="text-slate-800">{v} {pl !== undefined && <span className={cn('font-semibold', plClass(pl))}>{money(pl, { sign: true })}</span>}</dd>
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

function Breakdown({ title, rows }: { title: string; rows: GroupRow[] }) {
  return (
    <Card title={title} padding="none">
      <table className="w-full text-sm">
        <tbody className="divide-y divide-slate-200">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="px-4 py-2 text-slate-700">{r.key}</td>
              <td className="px-2 py-2 text-right text-slate-500 tabular-nums">{r.n}</td>
              <td className="px-2 py-2 text-right text-slate-600 tabular-nums">{money(r.proceeds)}</td>
              <td className={cn('px-4 py-2 text-right tabular-nums', plClass(r.pl))}>{money(r.pl, { sign: true })}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="px-4 py-3 text-slate-500">Nothing yet</td></tr>}
        </tbody>
      </table>
    </Card>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingSpinner fullPage />}>
      <PnlPage />
    </Suspense>
  );
}
