import { DEFAULT_INCOME_TAX_RATE, DEFAULT_SALES_TAX_RATE, isPlatformVenue } from './constants';
import { cardIndex, plSummary } from './metrics';
import { round2 } from './types';
import type { Ledger, LedgerDisposal, Ymd } from './types';

/**
 * Sales-tax rules are the user's own calls, ported exactly from card_pl
 * (bot.py /tax_collected, excel_export.py "Sales Tax" + "Net Taxable By Show"):
 *  1. Only cash SALES count. Trades are excluded entirely.
 *  2. Platform check runs FIRST: eBay/Whatnot/CollX/Veriswap (or a sale tagged
 *     PLATFORM) remit the tax themselves → informational only.
 *  3. PC (personal collection) sales and sales not at a known show → reported
 *     as "Other", NOT counted toward what you owe.
 *  4. Show sales: recorded sales_tax if > 0, otherwise ESTIMATED at `rate`
 *     (card_pl never treats a real show sale as $0 tax).
 * Not tax advice — these mirror how the user has chosen to track it.
 */

export type TaxBucket = 'OWED_RECORDED' | 'OWED_ESTIMATED' | 'PLATFORM' | 'OTHER';

export interface TaxedSale {
  disposalId: number;
  cardId: number;
  date: Ymd;
  proceeds: number;
  bucket: TaxBucket;
  tax: number; // recorded or estimated (0 for OTHER; recorded-or-0 for PLATFORM)
  reason: string;
}

export interface QuarterTax {
  year: number;
  quarter: number;
  start: Ymd;
  end: Ymd;
  rate: number;
  owed: number;
  owedRecorded: number;
  owedEstimated: number;
  owedSaleCount: number;
  estimatedSaleCount: number;
  estimatedProceeds: number;
  platformSaleCount: number;
  platformTax: number;
  otherSaleCount: number;
  otherProceeds: number;
  tradeCount: number;
  sales: TaxedSale[];
}

export function quarterBounds(year: number, quarter: number): { start: Ymd; end: Ymd } {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate(); // day 0 of next month
  const mm = (m: number) => String(m).padStart(2, '0');
  return { start: `${year}-${mm(startMonth)}-01`, end: `${year}-${mm(endMonth)}-${mm(lastDay)}` };
}

export function quarterOf(date: Ymd): { year: number; quarter: number } {
  return { year: Number(date.slice(0, 4)), quarter: Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1 };
}

function classifySale(d: LedgerDisposal, isPc: boolean, rate: number): Omit<TaxedSale, 'disposalId' | 'cardId' | 'date' | 'proceeds'> {
  const explicit = d.salesTax !== null && d.salesTax > 0 ? d.salesTax : null;
  if (d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue)) {
    return { bucket: 'PLATFORM', tax: explicit ?? 0, reason: 'Platform collects and remits' };
  }
  if (isPc) return { bucket: 'OTHER', tax: 0, reason: 'Personal collection sale' };
  if (d.showId === null) return { bucket: 'OTHER', tax: 0, reason: 'Not at a known show' };
  if (explicit !== null) return { bucket: 'OWED_RECORDED', tax: explicit, reason: 'Show sale, tax recorded' };
  return { bucket: 'OWED_ESTIMATED', tax: round2(d.proceeds * (rate / 100)), reason: `Show sale, estimated at ${rate}%` };
}

export function salesTaxForQuarter(ledger: Ledger, year: number, quarter: number, rate = DEFAULT_SALES_TAX_RATE): QuarterTax {
  const { start, end } = quarterBounds(year, quarter);
  const cards = cardIndex(ledger);
  const r: QuarterTax = {
    year, quarter, start, end, rate,
    owed: 0, owedRecorded: 0, owedEstimated: 0, owedSaleCount: 0, estimatedSaleCount: 0, estimatedProceeds: 0,
    platformSaleCount: 0, platformTax: 0, otherSaleCount: 0, otherProceeds: 0, tradeCount: 0, sales: [],
  };

  for (const d of ledger.disposals) {
    if (d.date < start || d.date > end) continue;
    if (d.type === 'TRADE') {
      r.tradeCount += 1;
      continue;
    }
    const c = classifySale(d, cards.get(d.cardId)?.collection === 'PC', rate);
    r.sales.push({ disposalId: d.id, cardId: d.cardId, date: d.date, proceeds: d.proceeds, ...c });
    switch (c.bucket) {
      case 'PLATFORM':
        r.platformSaleCount += 1;
        r.platformTax += c.tax;
        break;
      case 'OTHER':
        r.otherSaleCount += 1;
        r.otherProceeds += d.proceeds;
        break;
      case 'OWED_RECORDED':
        r.owedSaleCount += 1;
        r.owedRecorded += c.tax;
        break;
      case 'OWED_ESTIMATED':
        r.owedSaleCount += 1;
        r.estimatedSaleCount += 1;
        r.estimatedProceeds += d.proceeds;
        r.owedEstimated += c.tax;
        break;
    }
  }
  r.owedRecorded = round2(r.owedRecorded);
  r.owedEstimated = round2(r.owedEstimated);
  r.owed = round2(r.owedRecorded + r.owedEstimated);
  r.platformTax = round2(r.platformTax);
  r.otherProceeds = round2(r.otherProceeds);
  r.estimatedProceeds = round2(r.estimatedProceeds);
  return r;
}

export function quartersWithActivity(ledger: Ledger): { year: number; quarter: number }[] {
  const keys = new Set(ledger.disposals.map((d) => { const q = quarterOf(d.date); return `${q.year}-${q.quarter}`; }));
  return Array.from(keys)
    .map((k) => { const [y, q] = k.split('-').map(Number); return { year: y, quarter: q }; })
    .sort((a, b) => a.year - b.year || a.quarter - b.quarter);
}

export interface NetTaxableRow {
  showId: number;
  show: string;
  sold: number;
  bought: number;
  trades: number;
  net: number;
}

/**
 * excel_export.py "Net Taxable By Show": per show, non-platform non-PC cash
 * sale proceeds minus non-PC purchases made there. Combined across shows,
 * floored at 0 ONCE (not per show), then taxed at `rate`.
 */
export function netTaxableByShow(ledger: Ledger, rate = DEFAULT_SALES_TAX_RATE) {
  const cards = cardIndex(ledger);
  const rows: NetTaxableRow[] = ledger.shows.map((s) => {
    let sold = 0;
    let trades = 0;
    for (const d of ledger.disposals) {
      if (d.showId !== s.id || cards.get(d.cardId)?.collection === 'PC') continue;
      if (d.type === 'TRADE') trades += 1;
      else if (!(d.taxRemittedBy === 'PLATFORM' || isPlatformVenue(d.venue))) sold += d.proceeds;
    }
    const bought = ledger.cards
      .filter((c) => c.showId === s.id && c.acquisitionType === 'PURCHASE' && c.collection !== 'PC')
      .reduce((sum, c) => sum + c.costBasis, 0);
    return { showId: s.id, show: s.name, sold: round2(sold), bought: round2(bought), trades, net: round2(sold - bought) };
  });
  const combined = round2(rows.reduce((s, r) => s + r.sold, 0) - rows.reduce((s, r) => s + r.bought, 0));
  const taxable = Math.max(0, combined);
  return { rows, combined, taxable, rate, tax: round2(taxable * (rate / 100)) };
}

/** bot.py /tax_estimate — a gut-check set-aside number, NOT tax advice. */
export function incomeTaxEstimate(ledger: Ledger, year: string, rate = DEFAULT_INCOME_TAX_RATE) {
  const { sales, trades, realizedPl, expenses } = plSummary(ledger, { year });
  const taxableIncome = round2(realizedPl - expenses);
  return { year, rate, salesPl: sales.pl, tradesPl: trades.pl, realizedPl, expenses, taxableIncome, setAside: round2(Math.max(taxableIncome, 0) * (rate / 100)) };
}
