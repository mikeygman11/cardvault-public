/**
 * Plain-data shapes for the collection/business ledger. Every metric, tax and
 * reconcile function works on these (not Prisma rows) so the logic is pure,
 * unit-testable, and checkable against card_pl offline.
 *
 * Dates are 'YYYY-MM-DD' strings. Money is a number in dollars, rounded to
 * cents at the edges (round2).
 */

export type Ymd = string;
export type Collection = 'PC' | 'BUSINESS';
export type CardStatus = 'HOLDING' | 'SOLD' | 'TRADED';
export type AcquisitionType = 'PURCHASE' | 'TRADE_IN';
export type DisposalType = 'SALE' | 'TRADE';
export type TaxRemitter = 'PLATFORM' | 'ME';

export interface LedgerCard {
  id: number;
  cardName: string;
  subject: string | null;
  year: string | null;
  setName: string | null;
  variation: string | null;
  number: string | null;
  category: string | null;
  condition: string | null;
  quantity: number;
  dateAcquired: Ymd | null;
  acquisitionType: AcquisitionType;
  costBasis: number; // total for the lot
  currentValue: number | null; // total for the lot
  gradedCert: string | null;
  population: string | null;
  source: string | null;
  status: CardStatus;
  collection: Collection;
  location: string | null;
  paymentMethod: string | null;
  notes: string | null;
  lotId: string | null;
  showId: number | null;
  /** The trade this card was received in (cash view carries that trade's cost into it). */
  receivedInTradeId?: number | null;
}

export interface LedgerDisposal {
  id: number;
  cardId: number;
  date: Ymd;
  type: DisposalType;
  proceeds: number;
  costBasis: number;
  realizedPl: number;
  counterparty: string | null;
  venue: string | null;
  paymentMethod: string | null;
  salesTax: number | null;
  taxRemittedBy: TaxRemitter | null;
  cashPaid: number | null;
  cashReceived: number | null;
  notes: string | null;
  showId: number | null;
  /** For TRADE disposals: the trade the card was given up in. */
  tradeId?: number | null;
}

export interface LedgerTrade {
  id: number;
  date: Ymd;
  counterparty: string | null;
  notes: string | null;
}

export interface LedgerExpense {
  id: number;
  date: Ymd;
  category: string;
  description: string | null;
  amount: number;
  paymentMethod: string | null;
  showId: number | null;
}

export interface LedgerShow {
  id: number;
  name: string;
  startDate: Ymd;
  endDate: Ymd;
}

export interface Ledger {
  cards: LedgerCard[];
  disposals: LedgerDisposal[];
  expenses: LedgerExpense[];
  shows: LedgerShow[];
  trades?: LedgerTrade[];
}

/**
 * Round to cents, half-up on the DECIMAL value (1.325 → 1.33), the way sales
 * tax is computed. toPrecision strips float noise (1.325 * 100 is
 * 132.49999999999997 in binary) before rounding.
 */
export const round2 = (n: number) => {
  const cents = Number((Math.abs(n) * 100).toPrecision(12));
  return (Math.sign(n) * Math.round(cents)) / 100 || 0;
};
