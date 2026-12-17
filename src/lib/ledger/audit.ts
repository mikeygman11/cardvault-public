import { matchShow } from './shows';
import type { Ledger } from './types';

/**
 * Read-only data integrity checks — card_pl /audit's 7 checks plus the ones
 * card_pl couldn't catch. `fix` names a safe automatic repair the UI can offer.
 */
export type AuditFix = 'recomputePl' | 'syncStatus' | 'syncDisposalCost';

export interface AuditItem {
  kind: 'card' | 'disposal';
  id: number;
  cardId: number;
  label: string;
  detail: string;
}

export interface AuditCheck {
  key: string;
  title: string;
  severity: 'error' | 'warning' | 'info';
  help: string;
  fix?: AuditFix;
  items: AuditItem[];
}

const $ = (n: number) => `$${n.toFixed(2)}`;

export function runAudit(ledger: Ledger): AuditCheck[] {
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const disposalByCard = new Map(ledger.disposals.map((d) => [d.cardId, d]));
  const cardItem = (id: number, detail: string): AuditItem => ({ kind: 'card', id, cardId: id, label: `#${id} ${cards.get(id)?.cardName ?? ''}`, detail });
  const dispItem = (dId: number, cardId: number, detail: string): AuditItem => ({
    kind: 'disposal', id: dId, cardId, label: `#${cardId} ${cards.get(cardId)?.cardName ?? ''}`, detail,
  });

  const checks: AuditCheck[] = [
    {
      key: 'disposed-no-record', title: 'Marked sold/traded but no sale record', severity: 'error',
      help: "Its profit was never counted. Add the sale, or return the card to inventory if it wasn't sold.",
      items: ledger.cards.filter((c) => c.status !== 'HOLDING' && !disposalByCard.has(c.id)).map((c) => cardItem(c.id, c.status.toLowerCase())),
    },
    {
      key: 'holding-with-record', title: 'In inventory but has a sale record', severity: 'error', fix: 'syncStatus',
      help: 'The card status and its sale/trade disagree. Fixing sets the status from the sale record.',
      items: ledger.cards.filter((c) => c.status === 'HOLDING' && disposalByCard.has(c.id)).map((c) => cardItem(c.id, 'holding')),
    },
    {
      key: 'status-type-mismatch', title: 'Status disagrees with sale/trade type', severity: 'error', fix: 'syncStatus',
      help: 'e.g. marked "sold" but recorded as a trade. Fixing sets the status from the sale record.',
      items: ledger.disposals
        .filter((d) => { const c = cards.get(d.cardId); return c && c.status !== 'HOLDING' && c.status !== (d.type === 'SALE' ? 'SOLD' : 'TRADED'); })
        .map((d) => dispItem(d.id, d.cardId, `${cards.get(d.cardId)!.status.toLowerCase()} vs ${d.type === 'SALE' ? 'cash sale' : 'trade'}`)),
    },
    {
      key: 'pl-mismatch', title: "Realized P&L doesn't equal proceeds − cost", severity: 'error', fix: 'recomputePl',
      help: 'Usually a hand edit. Fixing recomputes P&L from proceeds and cost.',
      items: ledger.disposals
        .filter((d) => Math.abs(d.proceeds - d.costBasis - d.realizedPl) > 0.01)
        .map((d) => dispItem(d.id, d.cardId, `${$(d.proceeds)} − ${$(d.costBasis)} ≠ ${$(d.realizedPl)}`)),
    },
    {
      key: 'cost-mismatch', title: "Sale record's cost differs from the card's cost", severity: 'warning', fix: 'syncDisposalCost',
      help: "The card's cost was changed after it sold. Fixing copies the card's cost to the sale and recomputes P&L.",
      items: ledger.disposals
        .filter((d) => { const c = cards.get(d.cardId); return c && Math.abs(c.costBasis - d.costBasis) > 0.01; })
        .map((d) => dispItem(d.id, d.cardId, `card ${$(cards.get(d.cardId)!.costBasis)} vs sale ${$(d.costBasis)}`)),
    },
    {
      key: 'zero-proceeds', title: 'Sales/trades with $0 or negative proceeds', severity: 'warning',
      help: 'Not necessarily wrong (a wash trade), but worth a look.',
      items: ledger.disposals.filter((d) => d.proceeds <= 0).map((d) => dispItem(d.id, d.cardId, $(d.proceeds))),
    },
    {
      key: 'zero-basis', title: 'Holdings with $0 or negative cost', severity: 'warning',
      help: 'Likely a data-entry mistake; it overstates profit when sold.',
      items: ledger.cards.filter((c) => c.status === 'HOLDING' && c.costBasis <= 0).map((c) => cardItem(c.id, $(c.costBasis))),
    },
    {
      key: 'tax-no-remitter', title: "Sales tax collected but who remits it isn't set", severity: 'warning',
      help: "Set Tax Remitted By to Platform or Me so it's counted correctly.",
      items: ledger.disposals.filter((d) => (d.salesTax ?? 0) > 0 && d.taxRemittedBy === null).map((d) => dispItem(d.id, d.cardId, $(d.salesTax!))),
    },
    {
      key: 'unvalued', title: 'Holdings with no current value', severity: 'info',
      help: "They're left out of market value and unrealized gain. Reprice them, or let the next Card Ladder reconcile fill them in.",
      items: ledger.cards.filter((c) => c.status === 'HOLDING' && c.currentValue === null).map((c) => cardItem(c.id, `cost ${$(c.costBasis)}`)),
    },
    {
      key: 'show-ambiguous', title: 'Rows that could belong to more than one show', severity: 'info',
      help: 'Assigned to the earliest matching show so totals never double-count. Change it on the row if that is wrong.',
      items: [
        ...ledger.disposals
          .filter((d) => matchShow(ledger.shows, d.date, d.venue).ambiguous)
          .map((d) => dispItem(d.id, d.cardId, 'sale/trade')),
        ...ledger.cards
          .filter((c) => c.acquisitionType === 'PURCHASE' && matchShow(ledger.shows, c.dateAcquired, c.source).ambiguous)
          .map((c) => cardItem(c.id, 'purchase')),
      ],
    },
  ];
  return checks;
}
