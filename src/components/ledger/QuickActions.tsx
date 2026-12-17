'use client';

import { useState } from 'react';
import { CreditCard, Layers, Plus, ShoppingCart, X } from 'lucide-react';
import Button from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { BuyDialog, BuyLotDialog, ExpenseDialog } from './ActionDialogs';

/**
 * Log-something entry points: inline buttons on desktop, a floating "+" on
 * phones (where you're logging at a show). `onDone` refreshes the page data.
 */
export default function QuickActions({ onDone, defaultCollection }: { onDone: () => void; defaultCollection?: string }) {
  const [open, setOpen] = useState<null | 'buy' | 'lot' | 'expense'>(null);
  const [fab, setFab] = useState(false);
  const pick = (k: 'buy' | 'lot' | 'expense') => {
    setFab(false);
    setOpen(k);
  };

  return (
    <>
      <div className="hidden md:flex items-center gap-2">
        <Button size="sm" onClick={() => pick('buy')}><ShoppingCart size={14} /> Buy</Button>
        <Button size="sm" variant="secondary" onClick={() => pick('lot')}><Layers size={14} /> Lot</Button>
        <Button size="sm" variant="secondary" onClick={() => pick('expense')}><CreditCard size={14} /> Expense</Button>
      </div>

      <div className="md:hidden fixed right-4 bottom-20 z-40 flex flex-col items-end gap-2">
        {fab && (
          <>
            {([['buy', 'Buy a card', ShoppingCart], ['lot', 'Buy a lot', Layers], ['expense', 'Expense', CreditCard]] as const).map(([k, label, Icon]) => (
              <button key={k} onClick={() => pick(k)} className="flex items-center gap-2 rounded-full bg-white border border-slate-300 pl-3 pr-4 py-2 text-sm text-slate-900 shadow-lg">
                <Icon size={16} /> {label}
              </button>
            ))}
          </>
        )}
        <button
          onClick={() => setFab((x) => !x)}
          aria-label="Log something"
          className={cn('h-14 w-14 rounded-full shadow-xl flex items-center justify-center transition-colors', fab ? 'bg-white text-slate-800 ring-1 ring-slate-300' : 'bg-brand-600 text-white')}
        >
          {fab ? <X size={24} /> : <Plus size={26} />}
        </button>
      </div>

      {open === 'buy' && <BuyDialog open onClose={() => setOpen(null)} onDone={onDone} defaultCollection={defaultCollection} />}
      {open === 'lot' && <BuyLotDialog open onClose={() => setOpen(null)} onDone={onDone} />}
      {open === 'expense' && <ExpenseDialog open onClose={() => setOpen(null)} onDone={onDone} />}
    </>
  );
}
