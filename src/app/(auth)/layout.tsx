import { ReactNode } from 'react';
import { CreditCard } from 'lucide-react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-brand-600 rounded-xl mb-4">
            <CreditCard size={24} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">CardVault</h1>
          <p className="text-sm text-slate-600 mt-1">Inventory, sales and trades</p>
        </div>
        <div className="bg-white border border-slate-200 shadow-sm rounded-2xl p-8">
          {children}
        </div>
      </div>
    </div>
  );
}
