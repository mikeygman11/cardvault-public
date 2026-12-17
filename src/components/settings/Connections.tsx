'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { AlertTriangle, Check, ExternalLink, Mail, MessageCircle, MessageSquareText, Sheet, Terminal, type LucideIcon } from 'lucide-react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { api, fetcher } from '@/lib/fetcher';
import { cn } from '@/lib/utils';
import type { Setup } from './SetupChecklist';

type Key = Setup['connections'][number]['key'];
const ICON: Record<Key, LucideIcon> = { sheet: Sheet, discord: MessageCircle, commands: Terminal, email: Mail, text: MessageSquareText };
const TEST: Record<Key, string> = { sheet: 'Sync now', discord: 'Send a test', commands: 'Check it', email: 'Send a test', text: 'Send a test' };

/** Sheet, Discord, email and text: is it on, what's missing, and a button that proves it. */
export default function Connections() {
  const { data, error, mutate } = useSWR<Setup>('/api/setup', fetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Partial<Record<Key, { ok: boolean; text: string }>>>({});

  async function run(key: Key, id: string, fn: () => Promise<{ ok: boolean; text: string }>) {
    setBusy(id);
    let r: { ok: boolean; text: string };
    try {
      r = await fn();
    } catch (e) {
      r = { ok: false, text: e instanceof Error ? e.message : 'Something went wrong' };
    }
    setResults((p) => ({ ...p, [key]: r }));
    setBusy(null);
    void mutate();
  }

  const test = (key: Key) =>
    run(key, key, async () => {
      if (key === 'sheet') {
        const { result } = await api<{ result: { status: string; message: string } }>('/api/ledger/sheet-sync', 'POST');
        return { ok: result.status === 'ok', text: result.message };
      }
      const r = await api<{ state: string; detail: string }>('/api/setup/test', 'POST', { channel: key });
      return { ok: r.state === 'sent', text: r.detail };
    });

  const register = () =>
    run('commands', 'register', async () => {
      const r = await api<{ registered: string[] }>('/api/setup/discord-register', 'POST');
      return { ok: true, text: `Registered ${r.registered.length} commands. Reload Discord (Ctrl+R) and type / to see them.` };
    });

  return (
    <Card title="Connections">
      {error && <p className="text-sm text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Checking…</p>}
      {data && (
        <>
          <p className="text-sm text-slate-600">
            {data.live
              ? 'Settings go in Vercel → your project → Settings → Environment Variables. After adding one, redeploy, then come back and press the button.'
              : 'This is the copy on your computer. Connections run on the live site, so anything missing here may already be set there. Open Settings on the live site to check.'}
          </p>
          <ul className="mt-2 divide-y divide-slate-200">
            {data.connections.map((c) => {
              const Icon = ICON[c.key];
              const result = results[c.key];
              const state = result && !result.ok ? 'problem' : result?.ok ? 'working' : c.ready ? 'on' : c.problem ? 'problem' : 'off';
              const good = state === 'on' || state === 'working';
              return (
                <li key={c.key} className="flex gap-3 py-4 last:pb-0">
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', good ? 'bg-emerald-100 text-emerald-700' : state === 'problem' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-500')}>
                    <Icon size={20} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="text-base font-semibold text-slate-900">{c.title}</h3>
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', good ? 'bg-emerald-100 text-emerald-800' : state === 'problem' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-600')}>
                        {state === 'working' ? 'Working' : state === 'on' ? 'Set up' : state === 'problem' ? 'Needs fixing' : 'Not set up'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600">
                      {c.does}
                      {c.key === 'sheet' && data.lastSync && ` Last synced ${new Date(data.lastSync).toLocaleDateString()}.`}
                    </p>
                    {c.problem && !result && <p className="text-sm text-red-700">{c.problem}</p>}
                    {c.missing.length > 0 && (
                      <details open={c.key === 'discord'}>
                        <summary className="cursor-pointer text-sm font-medium text-brand-700">{c.missing.length === 1 ? '1 setting to add' : `${c.missing.length} settings to add`}</summary>
                        <ol className="mt-2 space-y-2">
                          {c.missing.map((m) => (
                            <li key={m.name} className="text-sm">
                              <code className="break-all rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-800">{m.name}</code>
                              <p className="mt-0.5 text-slate-600">{m.where}</p>
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                    {c.tip && !c.ready && <p className="text-sm text-slate-500">{c.tip}</p>}
                    <div className="flex flex-wrap items-center gap-3">
                      {(c.ready || c.problem) && <Button size="sm" variant="secondary" loading={busy === c.key} disabled={!!busy} onClick={() => test(c.key)}>{TEST[c.key]}</Button>}
                      {c.key === 'commands' && data.discordReady && <Button size="sm" variant="secondary" loading={busy === 'register'} disabled={!!busy} onClick={register}>Register commands</Button>}
                      {c.link && <a href={c.link.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">{c.link.label}<ExternalLink size={13} /></a>}
                    </div>
                    {result && (
                      <p role="status" className={cn('flex items-start gap-1.5 break-words text-sm', result.ok ? 'text-emerald-700' : 'text-red-700')}>
                        {result.ok ? <Check size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
                        <span className="min-w-0">{result.text}</span>
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}
