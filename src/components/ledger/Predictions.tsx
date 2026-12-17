'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { fetcher } from '@/lib/fetcher';
import { predictPrice } from '@/lib/ledger/priceModel';
import type { PriceSummary } from '@/services/prices';
import { money } from './format';

export default function Predictions() {
  const { data, error } = useSWR<PriceSummary>('/api/ledger/prices', fetcher);
  const [value, setValue] = useState('');
  const [cost, setCost] = useState('');
  if (error) return <p>Could not load predictions.</p>;
  if (!data) return <p>Loading estimates...</p>;
  const { test, model, holding, useModel } = data;
  const estimate = model && useModel && +value > 0 && cost && +cost >= 0
    ? predictPrice(model, +value, +cost) : null;
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="font-semibold">Estimated sale value of your holdings</h2>
    <p className="text-3xl font-bold">{money(holding.expected)}</p>
    <p className="text-sm text-slate-600">Card Ladder value {money(holding.ladder)}. Excludes {holding.noValue} unpriced cards. Estimates never change your stats.</p>
    {test && <p className="text-sm">Across {test.n} past transactions, the typical prediction missed by {(test.miss * 100).toFixed(1)}% versus {(test.ladderMiss * 100).toFixed(1)}% for Card Ladder.</p>}
    {!useModel ? <p>Using Card Ladder values until predictions prove more accurate.</p> : <>
      <h3 className="font-semibold">Estimate a card</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Card Ladder value ($)<input className="block w-full rounded-lg border p-2" type="number" min="0" step="0.01" value={value} onChange={e => setValue(e.target.value)} /></label>
        <label>Your cost ($)<input className="block w-full rounded-lg border p-2" type="number" min="0" step="0.01" value={cost} onChange={e => setCost(e.target.value)} /></label>
      </div>
      {estimate && <p aria-live="polite">Estimated cash sale <b>{money(estimate.cash)}</b> ({money(estimate.lo)} to {money(estimate.hi)})</p>}
    </>}
  </section>;
}
