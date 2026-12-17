'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { CheckCircle2, Circle, RefreshCw } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fetcher } from '@/lib/fetcher';
import type { Connection } from '@/services/connections';

export interface Setup {
  connections: Connection[];
  lastSync: string | null;
  /** False on the copy running on the owner's computer. */
  live: boolean;
  groups: { title: string; note?: string; items: { key: string; label: string; ok: boolean; fix?: string }[] }[];
  discordReady: boolean;
}

/** What's configured (Vercel env) for the bot, /task, /ask, the slab scanner and the Sheet, plus the Discord register button. */
export default function SetupChecklist() {
  const { data, error, mutate, isValidating } = useSWR<Setup>('/api/setup', fetcher);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function register() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/setup/discord-register', { method: 'POST' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Failed');
      setMsg({ ok: true, text: `Registered ${body.registered.length} commands (${body.registered.map((n: string) => `/${n}`).join(', ')}). In Discord, type / to see them; reload Discord (Ctrl+R) if they don't show yet.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="All settings"
      titleAction={
        <button onClick={() => mutate()} className="p-1 text-slate-600 hover:text-slate-800" aria-label="Recheck">
          <RefreshCw size={15} className={isValidating ? 'animate-spin' : ''} />
        </button>
      }
    >
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-sm font-medium text-brand-700 hover:underline">
        {open ? 'Hide' : data ? `Show all ${data.groups.reduce((n, g) => n + g.items.length, 0)}, including the card scanner and building features from Discord` : 'Show all'}
      </button>
      {error && <p className="text-sm text-slate-600">{error.message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Checking…</p>}
      {data && open && (
        <div className="mt-4 space-y-5">
          <p className="text-xs text-slate-500">Settings live in Vercel → Settings → Environment Variables. After changing one, redeploy, then tap ↻.</p>
          {data.groups.map((g) => (
            <section key={g.title} className="space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900">{g.title}</h3>
              {g.items.map((i) => (
                <div key={i.key} className="flex items-start gap-2 text-sm">
                  {i.ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-700" /> : <Circle size={16} className="mt-0.5 shrink-0 text-slate-500" />}
                  <div className="min-w-0">
                    <p className={i.ok ? 'text-slate-800' : 'text-slate-700'}>
                      {i.label} {!i.ok && i.key !== 'GOOGLE' && <code className="ml-1 rounded bg-slate-100 px-1 text-[11px] text-amber-700">{i.key}</code>}
                    </p>
                    {!i.ok && i.fix && <p className="text-xs text-slate-500">{i.fix}</p>}
                  </div>
                </div>
              ))}
              {g.note && <p className="text-xs text-slate-500">{g.note}</p>}
              {g.title === 'Discord bot' && (
                <div className="pt-1">
                  <Button size="sm" variant="secondary" loading={busy} disabled={!data.discordReady} onClick={register}>Register Discord commands</Button>
                  {!data.discordReady && <p className="mt-1 text-xs text-slate-500">Needs the application ID and bot token first.</p>}
                  {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
