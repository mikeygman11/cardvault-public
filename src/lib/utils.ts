import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { format } from 'date-fns';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatPercent(value: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return format(d, 'MMM d, yyyy');
}

export function formatDateShort(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return format(d, 'MM/dd/yy');
}

export function calcGainLoss(
  cost: number,
  value: number
): { amount: number; pct: number } {
  const amount = value - cost;
  const pct = cost > 0 ? ((value - cost) / cost) * 100 : 0;
  return { amount, pct };
}

export function getSignalColor(signal: string): string {
  switch (signal.toUpperCase()) {
    case 'BULLISH':
    case 'BUY':
      return 'text-emerald-700';
    case 'BEARISH':
    case 'SELL':
      return 'text-red-700';
    case 'NEUTRAL':
    case 'HOLD':
      return 'text-yellow-400';
    default:
      return 'text-slate-600';
  }
}

export function getSignalBadgeVariant(
  signal: string
): 'green' | 'red' | 'yellow' | 'blue' | 'gray' {
  switch (signal.toUpperCase()) {
    case 'BULLISH':
    case 'BUY':
      return 'green';
    case 'BEARISH':
    case 'SELL':
      return 'red';
    case 'NEUTRAL':
    case 'HOLD':
      return 'yellow';
    default:
      return 'gray';
  }
}

export function truncate(str: string, length: number): string {
  if (str.length <= length) return str;
  return `${str.slice(0, length)}...`;
}
