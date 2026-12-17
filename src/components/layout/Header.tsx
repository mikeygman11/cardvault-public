'use client';

import { useSession, signOut } from 'next-auth/react';
import { LogOut } from 'lucide-react';
import { usePathname } from 'next/navigation';

const PAGE_TITLES: Record<string, string> = {
  '/today': 'Today',
  '/inventory': 'Inventory',
  '/net-cost': 'Spent & Sold',
  '/itemized': 'Itemized List',
  '/trades/lots': 'Trades in Your Lots Sheet',
  '/sales/backfill': 'Cash or Trade, in Bulk',
  '/trades/review': 'Sale or Trade?',
  '/scan': 'Scan a Card',
  '/sales': 'Sales',
  '/trades': 'Trades',
  '/pnl': 'Profit & Loss',
  '/tax': 'Sales Tax',
  '/shows': 'Shows',
  '/expenses': 'Expenses',
  '/reconcile': 'Card Ladder',
  '/audit': 'Data Audit',
  '/activity': 'Activity Log',
  '/settings': 'Settings',
};

function getPageTitle(pathname: string): string {
  if (pathname in PAGE_TITLES) return PAGE_TITLES[pathname];
  const best = Object.keys(PAGE_TITLES).filter((k) => pathname.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
  return best ? PAGE_TITLES[best] : 'CardVault';
}

export default function Header() {
  const { data: session } = useSession();
  const pathname = usePathname();
  const title = getPageTitle(pathname);

  return (
    <header className="h-14 bg-white/95 backdrop-blur border-b border-slate-200 flex items-center justify-between px-5 md:px-6 sticky top-0 z-20">
      <h1 className="text-lg font-bold text-slate-900 tracking-tight">{title}</h1>

      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 bg-gradient-to-br from-amber-500 to-amber-600 rounded-full flex items-center justify-center ring-2 ring-amber-500/20">
            <span className="text-xs font-bold text-slate-900">
              {session?.user?.name?.charAt(0)?.toUpperCase() ?? 'U'}
            </span>
          </div>
          <span className="text-sm font-medium text-slate-700 hidden sm:block">
            {session?.user?.name ?? session?.user?.email}
          </span>
        </div>

        <button
          onClick={() => signOut({ callbackUrl: '/login' })}
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-600 hover:text-slate-800 hover:bg-slate-100 transition-colors"
        >
          <LogOut size={14} />
          Sign out
        </button>
      </div>
    </header>
  );
}
