'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Camera, ImageOff, Trash2, X } from 'lucide-react';
import { api, fetcher } from '@/lib/fetcher';
import { uploadCardPhoto } from '@/lib/photo';
import { cn } from '@/lib/utils';

interface Photo { id: number; cardId: number; side: 'front' | 'back' | 'other' }
const KEY = '/api/ledger/photos';

/** Every card's photos, front first. One small request shared by the whole page. */
export function usePhotos(): { ready: boolean; photos: Map<number, Photo[]> } {
  const { data } = useSWR<Photo[]>(KEY, fetcher, { revalidateOnFocus: false });
  return useMemo(() => {
    const m = new Map<number, Photo[]>();
    for (const p of data ?? []) m.set(p.cardId, [...(m.get(p.cardId) ?? []), p]);
    return { ready: !!data, photos: m };
  }, [data]);
}

const SIZES = { sm: 'h-14 w-10', lg: 'h-24 w-[4.25rem]' };

/** Small picture next to a card. Renders nothing without a photo, unless `empty`. */
export function CardThumb({ cardId, size = 'sm', link = true, empty = false }: { cardId: number; size?: keyof typeof SIZES; link?: boolean; empty?: boolean }) {
  const p = usePhotos().photos.get(cardId)?.[0];
  if (!p && !empty) return null;
  const inner = p ? (
    // eslint-disable-next-line @next/next/no-img-element -- private, per-user image route; next/image can't send the session
    <img src={`/api/ledger/photos/${p.id}?size=thumb`} alt={`Card #${cardId}`} loading="lazy" className={cn('shrink-0 rounded-md border border-slate-300 object-cover', SIZES[size])} />
  ) : (
    <span className={cn('flex shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-slate-300 text-[10px] text-slate-500', SIZES[size])}>
      <ImageOff size={14} />#{cardId}
    </span>
  );
  return link ? <Link href={`/inventory/${cardId}`} title={`Open #${cardId}`}>{inner}</Link> : inner;
}

/** The card page's photos: tap to enlarge, add front/back from the camera or files. */
export default function CardPhotos({ cardId }: { cardId: number }) {
  const photos = usePhotos().photos.get(cardId) ?? [];
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState<Photo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const side = photos.some((p) => p.side === 'front') ? (photos.some((p) => p.side === 'back') ? 'other' : 'back') : 'front';

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await mutate(KEY);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  const add = (f: File) =>
    run(async () => {
      const url = URL.createObjectURL(f);
      try {
        await uploadCardPhoto(cardId, url, side);
      } catch (e) {
        throw e instanceof DOMException ? new Error("Your browser couldn't open that photo. Try a JPEG or PNG.") : e;
      } finally {
        URL.revokeObjectURL(url);
      }
    });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        {photos.map((p) => (
          <button key={p.id} onClick={() => setOpen(p)} className="text-center" aria-label={`Enlarge ${p.side} photo`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/ledger/photos/${p.id}?size=thumb`} alt={`${p.side} of card #${cardId}`} className="h-36 w-[6.5rem] rounded-lg border border-slate-300 object-cover hover:border-brand-500" />
            <span className="text-[11px] text-slate-500">{p.side}</span>
          </button>
        ))}
        {photos.length < 8 && (
          <button disabled={busy} onClick={() => input.current?.click()} className="flex h-36 w-[6.5rem] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 text-xs text-slate-600 hover:border-brand-500 hover:text-brand-700 disabled:opacity-50">
            <Camera size={20} /> {busy ? 'Saving…' : `Add ${side === 'other' ? 'photo' : side}`}
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(f); e.target.value = ''; }} />
      {err && <p className="text-sm text-red-700">{err}</p>}

      {open && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-black/90 p-4" onClick={() => setOpen(null)} role="dialog" aria-label="Card photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/ledger/photos/${open.id}`} alt={`${open.side} of card #${cardId}`} className="max-h-[80vh] max-w-full rounded-lg object-contain" />
          <div className="flex gap-3" onClick={(e) => e.stopPropagation()}>
            <button className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800" onClick={() => setOpen(null)}><X size={14} /> Close</button>
            <button className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-3 py-2 text-sm text-red-700" onClick={() => { if (window.confirm('Delete this photo? This can’t be undone.')) { const id = open.id; setOpen(null); void run(() => api(`/api/ledger/photos/${id}`, 'DELETE')); } }}><Trash2 size={14} /> Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}
