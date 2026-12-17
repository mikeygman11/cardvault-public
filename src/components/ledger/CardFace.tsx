'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Camera } from 'lucide-react';
import { usePhotos } from '@/components/ledger/CardPhotos';
import { uploadCardPhoto } from '@/lib/photo';
import type { Picture } from '@/lib/ledger/suggest';
import { cn } from '@/lib/utils';

const get = (url: string): Promise<Picture | null> => fetch(url).then((r) => (r.ok ? r.json() : null));

/** True once the element has been near the screen, so long lists don't look up every picture at once. */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || seen) return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    o.observe(ref.current);
    return () => o.disconnect();
  }, [seen]);
  return { ref, seen };
}

/** What eBay shows for a card: by card number, or by name for one that isn't in the app yet. */
export function usePicture(key: { id?: number; q?: string } | null): Picture | null {
  const q = key?.q?.trim() ?? '';
  const url = key?.id ? `/api/ledger/cards/picture?id=${key.id}` : q.length >= 6 ? `/api/ledger/cards/picture?q=${encodeURIComponent(q)}` : null;
  return useSWR(url, get, { revalidateOnFocus: false, revalidateIfStale: false }).data ?? null;
}

/**
 * A card's face: your own photo, else an eBay picture of the same card (marked
 * so), else a drawn card. `camera` adds a button to take your own.
 */
export default function CardFace({ cardId, name, src, camera, onPick, className }: {
  cardId?: number;
  name: string;
  src?: string | null;
  camera?: boolean;
  /** For a card not saved yet: hands back the chosen photo instead of uploading it. */
  onPick?: (url: string) => void;
  className?: string;
}) {
  const { ready, photos } = usePhotos();
  const { mutate } = useSWRConfig();
  const { ref, seen } = useSeen<HTMLDivElement>();
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const own = cardId === undefined ? undefined : photos.get(cardId)?.[0];
  const mine = src ?? (own ? `/api/ledger/photos/${own.id}` : null);
  const ebay = usePicture(seen && ready && !mine ? { id: cardId, q: cardId === undefined ? name : undefined } : null);
  const img = mine ?? (dead ? null : ebay?.image ?? null);

  async function take(f: File) {
    const url = URL.createObjectURL(f);
    if (onPick) return onPick(url);
    if (cardId === undefined) return;
    setBusy(true);
    setErr(false);
    try {
      await uploadCardPhoto(cardId, url);
      await mutate('/api/ledger/photos');
    } catch {
      setErr(true);
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
    }
  }

  return (
    <div ref={ref} className={cn('relative aspect-[5/7] overflow-hidden rounded-lg border border-slate-200 bg-slate-950', className)}>
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element -- private route or eBay thumbnail
        <img src={img} alt={name} loading="lazy" onError={() => !mine && setDead(true)} className="h-full w-full object-contain" />
      ) : (
        <div className="h-full bg-gradient-to-br from-slate-600 via-slate-800 to-slate-950 p-[9%]">
          <p className="line-clamp-5 pr-[12%] text-[11px] font-semibold leading-tight text-slate-200">{name}</p>
        </div>
      )}
      {img && !mine && (
        <span title={`Picture from an eBay listing: ${ebay?.title ?? ''}`} className="absolute left-0 top-0 rounded-br-md bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">eBay</span>
      )}
      {camera && (
        <>
          <button
            type="button" disabled={busy} onClick={() => input.current?.click()} title={mine ? 'Change the photo' : 'Use my own photo'} aria-label={`Take a photo of ${name}`}
            className={cn('absolute bottom-1 right-1 rounded-full bg-black/75 p-2 text-slate-200 hover:text-amber-300', busy && 'animate-pulse', err && 'text-red-400')}
          >
            <Camera size={14} />
          </button>
          <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }} />
        </>
      )}
    </div>
  );
}
