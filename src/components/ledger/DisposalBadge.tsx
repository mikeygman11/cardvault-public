import type { ApiCard } from './types';
import { money, ymd } from './format';

export default function DisposalBadge({ card }: { card: ApiCard }) {
  if (card.status === 'HOLDING') return null;
  const d = card.disposal;
  return (
    <span className="inline-block rounded-md bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-800">
      {card.status === 'SOLD' ? 'Sold' : 'Traded'}{d && ` for ${money(d.proceeds)} · ${ymd(d.date)}`}
    </span>
  );
}
