'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Boxes,
  Receipt,
  LineChart,
  Landmark,
  CalendarDays,
  CreditCard,
  GitCompareArrows,
  ShieldCheck,
  History,
  MoreHorizontal,
  X,
  ArrowRightLeft,
  ScanLine,
  Sunrise,
  Wallet,
  ClipboardList,
} from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { signOut } from 'next-auth/react';

type NavItem = { href: string; icon: typeof Boxes; label: string };

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: 'Every day',
    items: [
      { href: '/today', icon: Sunrise, label: 'Today' },
      { href: '/inventory', icon: Boxes, label: 'Inventory' },
      { href: '/scan', icon: ScanLine, label: 'Scan' },
      { href: '/sales', icon: Receipt, label: 'Sales' },
      { href: '/trades', icon: ArrowRightLeft, label: 'Trades' },
      { href: '/shows', icon: CalendarDays, label: 'Shows' },
    ],
  },
  {
    label: 'Money',
    items: [
      { href: '/pnl', icon: LineChart, label: 'Profit & loss' },
      { href: '/net-cost', icon: Wallet, label: 'Spent & sold' },
      { href: '/itemized', icon: ClipboardList, label: 'Itemized list' },
      { href: '/expenses', icon: CreditCard, label: 'Expenses' },
      { href: '/tax', icon: Landmark, label: 'Sales tax' },
    ],
  },
  {
    label: 'Upkeep',
    items: [
      { href: '/reconcile', icon: GitCompareArrows, label: 'Card Ladder' },
      { href: '/audit', icon: ShieldCheck, label: 'Check my data' },
      { href: '/activity', icon: History, label: 'Activity & undo' },
      { href: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

const allItems = navGroups.flatMap((g) => g.items);
const MOBILE_PRIMARY = ['/today', '/inventory', '/scan', '/shows'];
const mobilePrimary = MOBILE_PRIMARY.map((h) => allItems.find((i) => i.href === h)!);

function useIsActive() {
  const pathname = usePathname();
  // Longest matching href wins, so /trading/evaluate doesn't also light up /trading.
  const best = allItems
    .filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (href: string) => href === best;
}

function CardVaultLogo({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="gemGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f59e0b" />
          <stop offset="50%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <linearGradient id="gemShine" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef3c7" stopOpacity="0.8" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Gem shape */}
      <polygon points="16,3 28,11 28,21 16,29 4,21 4,11" fill="url(#gemGrad)" />
      <polygon points="16,3 28,11 16,14" fill="url(#gemShine)" opacity="0.6" />
      <polygon points="4,11 16,14 16,3" fill="white" opacity="0.15" />
      {/* Inner facets */}
      <polygon points="16,14 28,11 28,21 16,29 4,21 4,11" fill="none" stroke="#fef3c7" strokeWidth="0.5" opacity="0.4" />
      <line x1="16" y1="3" x2="16" y2="29" stroke="#fef3c7" strokeWidth="0.5" opacity="0.3" />
      <line x1="4" y1="11" x2="28" y2="21" stroke="#fef3c7" strokeWidth="0.5" opacity="0.2" />
      <line x1="28" y1="11" x2="4" y2="21" stroke="#fef3c7" strokeWidth="0.5" opacity="0.2" />
    </svg>
  );
}

export default function Sidebar() {
  const isActive = useIsActive();
  const { data: session } = useSession();
  const [collapsed, setCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'hidden md:flex flex-col bg-white border-r border-slate-200 transition-all duration-300 relative',
          collapsed ? 'w-16' : 'w-64'
        )}
      >
        {/* Logo */}
        <div className={cn('flex items-center gap-3 px-4 py-5 border-b border-slate-200', collapsed && 'justify-center')}>
          <div className="flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center bg-amber-500/10 ring-1 ring-amber-500/30">
            <CardVaultLogo size={26} />
          </div>
          {!collapsed && (
            <div>
              <p className="text-sm font-bold text-slate-900 tracking-wide">CardVault</p>
              <p className="text-xs text-slate-500 font-medium">Inventory &amp; sales</p>
            </div>
          )}
        </div>

        {/* Collapse toggle */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="absolute -right-3 top-14 z-10 w-6 h-6 bg-slate-100 border border-slate-300 rounded-full flex items-center justify-center text-slate-600 hover:text-slate-800 hover:bg-slate-200 transition-colors"
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
        </button>

        {/* Nav */}
        <nav className="flex-1 py-4 overflow-y-auto px-2 space-y-4">
          {navGroups.map((group) => (
            <div key={group.label} className="space-y-0.5">
              {!collapsed && (
                <p className="px-3 pb-1 text-xs font-semibold text-slate-500">{group.label}</p>
              )}
              {group.items.map(({ href, icon: Icon, label }) => {
                const active = isActive(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    className={cn(
                      'flex items-center gap-3 px-3 py-2 rounded-xl transition-all duration-150 group',
                      active ? 'bg-brand-50 text-brand-700' : 'text-slate-700 hover:text-slate-900 hover:bg-slate-100',
                      collapsed && 'justify-center px-2'
                    )}
                    title={collapsed ? label : undefined}
                  >
                    <Icon size={18} className="flex-shrink-0" />
                    {!collapsed && (
                      <span className={cn('text-sm', active ? 'font-semibold' : 'font-medium')}>{label}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* User info */}
        <div className={cn('border-t border-slate-200 p-3', collapsed && 'flex justify-center')}>
          {!collapsed ? (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-gradient-to-br from-amber-500 to-amber-600 rounded-full flex items-center justify-center flex-shrink-0 ring-2 ring-amber-500/20">
                <span className="text-xs font-bold text-slate-900">
                  {session?.user?.name?.charAt(0)?.toUpperCase() ?? 'U'}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-slate-800 truncate">
                  {session?.user?.name ?? 'User'}
                </p>
                <p className="text-xs text-slate-500 truncate">{session?.user?.email}</p>
              </div>
              <button
                onClick={() => signOut({ callbackUrl: '/login' })}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
                title="Sign out"
              >
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
              title="Sign out"
            >
              <LogOut size={16} />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile bottom nav: the pages used at shows (Scan in the middle), plus "More" for everything */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-slate-200 flex"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {mobilePrimary.map(({ href, icon: Icon, label }) => (
          <Link
            key={href}
            href={href}
            className={cn('flex-1 flex flex-col items-center gap-0.5 py-2 px-1 text-center', isActive(href) ? 'text-brand-700' : 'text-slate-600')}
          >
            <Icon size={20} />
            <span className="text-xs font-medium">{label}</span>
          </Link>
        ))}
        <button
          onClick={() => setMoreOpen(true)}
          className={cn(
            'flex-1 flex flex-col items-center gap-0.5 py-2 px-1 text-center',
            !mobilePrimary.some((i) => isActive(i.href)) ? 'text-brand-700' : 'text-slate-600'
          )}
        >
          <MoreHorizontal size={20} />
          <span className="text-xs font-medium">More</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-[55]" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-0 bg-slate-900/40" />
          <div
            className="absolute bottom-0 left-0 right-0 max-h-[80vh] overflow-y-auto bg-white border-t border-slate-200 rounded-t-2xl p-4 pb-24 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-800">All pages</p>
              <button onClick={() => setMoreOpen(false)} className="p-1 text-slate-600"><X size={18} /></button>
            </div>
            {navGroups.map((group) => (
              <div key={group.label}>
                <p className="pb-2 text-xs font-semibold text-slate-500">{group.label}</p>
                <div className="grid grid-cols-3 gap-2">
                  {group.items.map(({ href, icon: Icon, label }) => (
                    <Link
                      key={href}
                      href={href}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        'flex flex-col items-center gap-1 rounded-xl border p-3 text-center',
                        isActive(href) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 bg-slate-50 text-slate-700'
                      )}
                    >
                      <Icon size={20} />
                      <span className="text-xs font-medium leading-tight">{label}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
            <button
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-slate-200 py-2.5 text-sm text-slate-600"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      )}
    </>
  );
}
