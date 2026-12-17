import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <div className="text-center space-y-4">
        <p className="text-6xl font-black text-slate-300">404</p>
        <h2 className="text-xl font-bold text-slate-800">Page not found</h2>
        <Link href="/dashboard" className="inline-block px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 transition-colors">
          Back to Dashboard
        </Link>
      </div>
    </div>
  );
}
