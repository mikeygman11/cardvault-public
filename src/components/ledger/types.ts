/** JSON shapes returned by /api/ledger/* (Prisma Decimals arrive as strings, dates as ISO strings). */

export type Money = string | number;
export type Collection = 'PC' | 'BUSINESS';

export interface ApiDisposal {
  id: number;
  cardId: number;
  date: string;
  type: 'SALE' | 'TRADE';
  proceeds: Money;
  costBasis: Money;
  realizedPl: Money;
  counterparty: string | null;
  venue: string | null;
  paymentMethod: string | null;
  salesTax: Money | null;
  taxRemittedBy: 'PLATFORM' | 'ME' | null;
  cashPaid: Money | null;
  cashReceived: Money | null;
  notes: string | null;
  showId: number | null;
  tradeId?: number | null;
  show?: { id: number; name: string } | null;
  card?: { id: number; cardName: string; subject: string | null; collection: Collection; category: string | null };
}

export interface ApiCard {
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
  dateAcquired: string | null;
  acquisitionType: 'PURCHASE' | 'TRADE_IN';
  costBasis: Money;
  currentValue: Money | null;
  gradedCert: string | null;
  population: string | null;
  source: string | null;
  status: 'HOLDING' | 'SOLD' | 'TRADED';
  collection: Collection;
  location: string | null;
  paymentMethod: string | null;
  notes: string | null;
  lotId: string | null;
  showId: number | null;
  receivedInTradeId?: number | null;
  show?: { id: number; name: string } | null;
  disposal?: ApiDisposal | null;
}

export interface ApiShow {
  id: number;
  name: string;
  startDate: string;
  endDate: string;
}
