import { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  title?: string;
  titleAction?: ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  variant?: 'default' | 'premium' | 'highlight';
  children: ReactNode;
}

export default function Card({
  title,
  titleAction,
  padding = 'md',
  variant = 'default',
  className,
  children,
  ...props
}: CardProps) {
  const paddings = {
    none: '',
    sm: 'p-4',
    md: 'p-5',
    lg: 'p-6',
  };

  const variants = {
    default: 'bg-white border border-slate-200 rounded-2xl shadow-card-premium',
    premium: 'bg-white border border-slate-200 rounded-2xl shadow-card-premium',
    highlight: 'bg-amber-50 border border-amber-500/20 rounded-2xl shadow-card-premium',
  };

  return (
    <div
      className={cn(variants[variant], className)}
      {...props}
    >
      {title && (
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900 tracking-tight">{title}</h3>
          {titleAction && <div>{titleAction}</div>}
        </div>
      )}
      <div className={cn(paddings[padding])}>{children}</div>
    </div>
  );
}
