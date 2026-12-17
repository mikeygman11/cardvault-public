import type { TradeSummary } from './tradeBook';
import { round2 } from './types';

// The confirmation must still describe the same cards, cash and later sale statuses.
export function tradeRevision(t: {
  given: Pick<TradeSummary['given'][number], 'cardId' | 'disposalId' | 'cashPaid' | 'cashReceived' | 'tradeValue'>[];
  received: Pick<TradeSummary['received'][number], 'id' | 'status' | 'basis'>[];
}) {
  return JSON.stringify([
    t.given.map(g => [g.cardId, g.disposalId, g.cashPaid, g.cashReceived, round2(g.tradeValue)]).sort(),
    t.received.map(r => [r.id, r.status, r.basis]).sort(),
  ]);
}
