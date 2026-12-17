'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import { Camera, CheckCircle2, ExternalLink, FileImage, Flashlight, Keyboard, Loader2, ScanLine, Sparkles } from 'lucide-react';
import Button from '@/components/ui/Button';
import { usePhotos } from '@/components/ledger/CardPhotos';
import { money, num } from '@/components/ledger/format';
import type { ApiCard } from '@/components/ledger/types';
import { api } from '@/lib/fetcher';
import { GRADERS, parseScan, rawCardName, slabCardName, slabCondition, type Grader, type RawCardInfo, type SlabInfo } from '@/lib/ledger/slab';
import { uploadCardPhoto } from '@/lib/photo';
import { cn } from '@/lib/utils';

/**
 * Scan a card at a show: line it up, tap the shutter, and the photo is kept on
 * the card. Slabs: the cert comes from the barcode/QR code (read live, or out
 * of the photo) or from the printed label by AI; the app finds the card in your
 * inventory, or fills in a new one. Raw cards: AI works out what it is from the
 * photo. Built for a phone.
 */

interface Lookup {
  company: Grader;
  cert: string;
  verifyUrl: string;
  matches: ApiCard[];
  official: { ok: true; info: SlabInfo } | { ok: false; reason: string; message: string } | null;
}

type Controls = { stop: () => void; switchTorch?: (on: boolean) => Promise<void> };

const MAX_SIDE = 1600;

/** Shrink a frame/photo to a JPEG data URL small enough to upload quickly. */
function toJpeg(source: HTMLVideoElement | HTMLImageElement): string | null {
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!w || !h) return null;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** The guide box, as a share of the camera view's height, and its width:height. */
const CARD_GUIDE = 0.86;
const CARD_SHAPE = 5 / 7;
const SLAB_SHAPE = 0.62;

/** Just the part of the frame inside the card guide (the video is shown cropped to fill its box). */
function cropToGuide(v: HTMLVideoElement, shape: number): string | null {
  const { videoWidth: vw, videoHeight: vh, clientWidth: bw, clientHeight: bh } = v;
  if (!vw || !vh || !bw || !bh) return null;
  const shown = Math.max(bw / vw, bh / vh);
  const h = Math.min(vh, (bh * CARD_GUIDE * 1.06) / shown);
  const w = Math.min(vw, h * shape * 1.04);
  const scale = Math.min(1, MAX_SIDE / h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(v, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}

async function newReader() {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.QR_CODE, BarcodeFormat.CODE_39, BarcodeFormat.DATA_MATRIX, BarcodeFormat.ITF]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
}

export default function ScanPage() {
  const [mode, setMode] = useState<'camera' | 'manual' | 'result' | 'raw'>('camera');
  const [kind, setKind] = useState<'slab' | 'raw'>('slab');
  const [raw, setRaw] = useState<{ info: RawCardInfo; matches: ApiCard[] } | null>(null);
  const [company, setCompany] = useState<Grader>('PSA');
  const [guessed, setGuessed] = useState(false);
  const [cert, setCert] = useState('');
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [label, setLabel] = useState<SlabInfo | null>(null);
  const [photo, setPhoto] = useState<string | null>(null); // the picture you took
  /** The barcode was read live; waiting for the photo. */
  const [code, setCode] = useState<{ company: Grader; cert: string } | null>(null);
  const [busy, setBusy] = useState<'lookup' | 'label' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const find = useCallback(async (c: Grader, n: string) => {
    setBusy('lookup');
    setErr(null);
    try {
      const r = await fetch(`/api/ledger/scan?company=${c}&cert=${encodeURIComponent(n)}`).then(async (res) => {
        const b = await res.json();
        if (!res.ok) throw new Error(b.error ?? 'Lookup failed');
        return b as Lookup;
      });
      setLookup(r);
      setMode('result');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Lookup failed');
    } finally {
      setBusy(null);
    }
  }, []);

  const readLabel = useCallback(async (image: string) => {
    setBusy('label');
    setErr(null);
    try {
      const { label: l } = await api<{ label: SlabInfo }>('/api/ledger/scan/label', 'POST', { image });
      setLabel(l);
      if (l.cert) {
        setCompany(l.company);
        setGuessed(false);
        setCert(l.cert);
        await find(l.company, l.cert);
      } else {
        setCompany(l.company);
        setMode('manual');
        setErr("Read the label, but couldn't make out the cert number. Type it in below.");
      }
    } catch (e) {
      // The photo is kept, so typing the cert still finishes the job.
      setErr(`${(e instanceof Error ? e.message : "Couldn't read the label").replace(/\.+$/, '')}. Type the cert number instead; your photo is kept.`);
      setMode('manual');
    } finally {
      setBusy(null);
    }
  }, [find]);

  async function readRaw(image: string) {
    setPhoto(image);
    setBusy('label');
    setErr(null);
    setRaw(null);
    try {
      setRaw(await api<{ info: RawCardInfo; matches: ApiCard[] }>('/api/ledger/scan/raw', 'POST', { image }));
    } catch (e) {
      // Still let them add it by hand, with the photo.
      setErr(e instanceof Error ? e.message : "Couldn't read the card");
    } finally {
      setBusy(null);
      setMode('raw');
    }
  }

  /** A barcode or QR code, seen live or found in the photo. */
  const takeCode = useCallback((text: string): { company: Grader; cert: string } | null => {
    const c = parseScan(text);
    if (!c) {
      setErr(`Scanned "${text.slice(0, 40)}", which isn't a cert number. Try the barcode on the label, or just take the photo.`);
      return null;
    }
    setErr(null);
    setLabel(null);
    setCompany(c.company);
    setGuessed(c.guessed);
    setCert(c.cert);
    return { company: c.company, cert: c.cert };
  }, []);

  const onCode = useCallback((text: string) => {
    const c = takeCode(text);
    if (c) setCode(c);
    return !!c;
  }, [takeCode]);

  /** The shutter (or a photo from the library). */
  async function onPhoto(image: string) {
    if (kind === 'raw') return readRaw(image);
    setPhoto(image);
    if (code) return find(code.company, code.cert);
    setBusy('label');
    setErr(null);
    const text = await newReader().then((x) => x.decodeFromImageUrl(image)).then((x) => x.getText(), () => null);
    const c = text ? takeCode(text) : null;
    return c ? find(c.company, c.cert) : readLabel(image);
  }

  function reset() {
    setLookup(null);
    setLabel(null);
    setPhoto(null);
    setCode(null);
    setRaw(null);
    setCert('');
    setErr(null);
    setMode('camera');
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {mode === 'camera' && (
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 p-1">
          {(['slab', 'raw'] as const).map((k) => (
            <button key={k} disabled={!!busy} onClick={() => { setKind(k); setCode(null); setErr(null); }} aria-pressed={kind === k}
              className={cn('rounded-lg py-2 text-sm font-semibold', kind === k ? 'bg-brand-600 text-white' : 'text-slate-600')}>
              {k === 'slab' ? 'Graded' : 'Raw'}
            </button>
          ))}
        </div>
      )}
      {mode === 'camera' && (
        <CameraScanner
          key={kind}
          raw={kind === 'raw'}
          code={code ? `${code.company} ${code.cert}` : null}
          onCode={onCode}
          onPhoto={(img) => void onPhoto(img)}
          onSkip={() => code && void find(code.company, code.cert)}
          onManual={() => setMode('manual')}
          busy={busy}
        />
      )}

      {mode === 'manual' && (
        <ManualEntry
          company={company} cert={cert} photo={photo} busy={busy === 'lookup'}
          onChange={(c, n) => { setCompany(c); setCert(n); setGuessed(false); }}
          onFind={() => find(company, cert)}
          onCamera={reset}
        />
      )}

      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}

      {mode === 'result' && lookup && (
        <Result
          lookup={lookup}
          label={label}
          guessed={guessed}
          photo={photo}
          readingLabel={busy === 'label'}
          onReadLabel={() => photo && readLabel(photo)}
          onRetake={setPhoto}
          onSwitchCompany={(c) => { setGuessed(false); setCompany(c); void find(c, lookup.cert); }}
          onNext={reset}
        />
      )}

      {mode === 'raw' && photo && <RawResult photo={photo} read={raw} onNext={reset} />}
    </div>
  );
}

async function fileToJpeg(f: File): Promise<string | null> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return toJpeg(img);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function CameraScanner({ raw, code, onCode, onPhoto, onSkip, onManual, busy }: {
  raw: boolean;
  /** Cert already read from the barcode: only the photo is left. */
  code: string | null;
  onCode: (text: string) => boolean;
  onPhoto: (image: string) => void;
  onSkip: () => void;
  onManual: () => void;
  busy: 'lookup' | 'label' | null;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<Controls | null>(null);
  const done = useRef(false);
  const [state, setState] = useState<'starting' | 'live' | 'denied' | 'unavailable'>('starting');
  const [torch, setTorch] = useState<boolean | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const phoneCamera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [fileMsg, setFileMsg] = useState<string | null>(null);
  const shape = raw ? CARD_SHAPE : SLAB_SHAPE;

  useEffect(() => {
    let cancelled = false;
    done.current = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('unavailable');
        return;
      }
      try {
        const reader = await newReader();
        const c = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
          video.current!,
          (result) => {
            if (raw || !result || done.current) return;
            if (onCode(result.getText())) {
              done.current = true; // the camera stays on for the photo
              navigator.vibrate?.(60);
            }
          }
        );
        if (cancelled) {
          c.stop();
          return;
        }
        controls.current = c as Controls;
        setTorch(c.switchTorch ? false : null);
        setState('live');
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
      }
    })();
    return () => {
      cancelled = true;
      controls.current?.stop();
    };
  }, [onCode, raw]);

  function send(image: string) {
    done.current = true;
    setShot(image);
    onPhoto(image);
  }
  /** Take the picture here, or hand over to the phone's own camera when this page can't use it. */
  function shoot() {
    if (state !== 'live') return phoneCamera.current?.click();
    const image = video.current && cropToGuide(video.current, shape);
    if (!image) return;
    navigator.vibrate?.(30);
    send(image);
  }
  async function fromFile(f: File) {
    setFileMsg(null);
    const image = await fileToJpeg(f);
    if (image) send(image);
    else setFileMsg('Couldn’t open that photo.');
  }
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) void fromFile(f); e.target.value = ''; };

  return (
    <div className="space-y-3">
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-slate-700 bg-black">
        <video ref={video} className="h-full w-full object-cover" muted playsInline autoPlay />
        {/* eslint-disable-next-line @next/next/no-img-element -- the photo just taken */}
        {shot && busy && <img src={shot} alt="The photo you took" className="absolute inset-0 h-full w-full bg-black object-contain" />}
        {state === 'live' && !(shot && busy) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div style={{ height: `${CARD_GUIDE * 100}%`, aspectRatio: shape }} className={cn('rounded-xl border-2 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]', code ? 'border-emerald-400' : 'border-amber-400/80')} />
          </div>
        )}
        <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/80 to-transparent p-3 pb-6 text-center text-sm font-medium text-white">
          {busy ? (busy === 'label' ? (raw ? 'Working out the card…' : 'Reading the slab…') : 'Looking it up…')
            : state === 'starting' ? 'Starting camera…'
            : state === 'denied' ? 'This page can’t use the camera. Tap the button to use your phone’s camera.'
            : state === 'unavailable' ? 'Tap the button to take a photo.'
            : code ? <>Got {code}. Now take its photo.</>
            : raw ? 'Fit the card in the frame and take the photo' : 'Fit the slab in the frame and take the photo'}
        </div>
        {busy && <Loader2 className="absolute bottom-8 left-1/2 -ml-3.5 animate-spin text-amber-300" size={28} />}
        {!busy && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent p-4 pt-8">
            <button onClick={() => library.current?.click()} className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 text-white" aria-label="Choose a photo you already took" title="Choose a photo"><FileImage size={20} /></button>
            <button onClick={shoot} disabled={state === 'starting'} aria-label="Take photo" className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full border-4 border-white bg-white/25 transition active:scale-90 disabled:opacity-40">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-slate-900"><Camera size={24} /></span>
            </button>
            {torch !== null ? (
              <button
                onClick={async () => { await controls.current?.switchTorch?.(!torch); setTorch(!torch); }}
                className={cn('flex h-12 w-12 items-center justify-center rounded-full', torch ? 'bg-amber-400 text-slate-900' : 'bg-black/60 text-white')} aria-label="Flashlight"
              >
                <Flashlight size={20} />
              </button>
            ) : <span className="h-12 w-12" />}
          </div>
        )}
      </div>

      {!raw && (
        <div className="grid grid-cols-1 gap-2">
          {code
            ? <Button variant="secondary" disabled={!!busy} onClick={onSkip}>Skip the photo</Button>
            : <Button variant="secondary" disabled={!!busy} onClick={onManual}><Keyboard size={16} /> Type the cert number</Button>}
        </div>
      )}
      <input ref={phoneCamera} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} />
      <input ref={library} type="file" accept="image/*" className="hidden" onChange={pick} />
      {fileMsg && <p className="text-sm text-amber-700">{fileMsg}</p>}
      <p className="text-xs text-slate-600">
        {raw
          ? <>The photo is saved with the card. AI works out which card it is, so check the details: parallels are easy to mix up.</>
          : <>The photo is saved with the card. The cert comes from the barcode, QR code or label. If it won&apos;t read, get closer to the barcode first, then take the photo.</>}
      </p>
    </div>
  );
}

function ManualEntry({ company, cert, photo, busy, onChange, onFind, onCamera }: {
  company: Grader; cert: string; photo: string | null; busy: boolean;
  onChange: (c: Grader, cert: string) => void; onFind: () => void; onCamera: () => void;
}) {
  return (
    <form className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); onFind(); }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
      {photo && <img src={photo} alt="The slab you photographed" className="mx-auto max-h-72 rounded-lg object-contain" />}
      <CompanyChips value={company} onChange={(c) => onChange(c, cert)} />
      <input
        autoFocus inputMode="numeric" value={cert} onChange={(e) => onChange(company, e.target.value.replace(/[^\d]/g, ''))}
        placeholder="Cert number" className="block w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-lg tracking-widest text-slate-900 placeholder-slate-400"
      />
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onCamera}><Camera size={16} /> Camera</Button>
        <Button type="submit" className="flex-1" loading={busy} disabled={cert.length < 5}>Find card</Button>
      </div>
    </form>
  );
}

function CompanyChips({ value, onChange, hint }: { value: Grader; onChange: (c: Grader) => void; hint?: string }) {
  return (
    <div>
      <div className="flex gap-2">
        {GRADERS.map((g) => (
          <button key={g} type="button" onClick={() => onChange(g)}
            className={cn('flex-1 rounded-lg border px-2 py-1.5 text-sm font-semibold', value === g ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600')}>
            {g}
          </button>
        ))}
      </div>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Result({ lookup, label, guessed, photo, readingLabel, onReadLabel, onRetake, onSwitchCompany, onNext }: {
  lookup: Lookup; label: SlabInfo | null; guessed: boolean; photo: string | null; readingLabel: boolean;
  onReadLabel: () => void; onRetake: (image: string) => void; onSwitchCompany: (c: Grader) => void; onNext: () => void;
}) {
  // The official record wins; the label fills anything it lacks.
  const official = lookup.official?.ok ? lookup.official.info : null;
  const info: SlabInfo | null = official || label
    ? { ...(label ?? {}), ...Object.fromEntries(Object.entries(official ?? {}).filter(([, v]) => v !== null && v !== '')), company: lookup.company, cert: lookup.cert } as SlabInfo
    : null;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <PhotoTaken photo={photo} onTake={onRetake} />
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs text-slate-600">{lookup.company} cert</p>
            <p className="text-2xl font-bold tracking-wider text-slate-900 tabular-nums">{lookup.cert}</p>
          </div>
          <a href={lookup.verifyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100">
            Verify on {lookup.company} <ExternalLink size={12} />
          </a>
        </div>
        {guessed && <CompanyChips value={lookup.company} onChange={onSwitchCompany} hint="The barcode only has the number, so the grader is a guess. Tap the right one." />}

        {info ? (
          <div className="rounded-xl bg-slate-50 p-3">
            <p className="font-semibold text-slate-900">{slabCardName(info)}</p>
            <p className="mt-0.5 text-xs text-slate-600">
              {info.gradeLabel ? `${info.gradeLabel} · ` : ''}{slabCondition(info)}
              {info.population != null ? ` · pop ${info.population}` : ''}
              {official ? ` · from ${lookup.company}'s records` : ' · read from the label: check it'}
            </p>
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            {lookup.official && !lookup.official.ok && <p className="text-xs text-slate-600">{lookup.official.message}</p>}
            {lookup.company !== 'PSA' && <p className="text-xs text-slate-600">{lookup.company} has no public lookup the app can use, so the details come from the label.</p>}
            {photo && (
              <Button size="sm" variant="secondary" loading={readingLabel} onClick={onReadLabel}><Sparkles size={14} /> Read the label for the card details</Button>
            )}
          </div>
        )}
      </div>

      {lookup.matches.length > 0 ? (
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 size={16} /> In your inventory</p>
          {lookup.matches.map((c) => (
            <div key={c.id} className="space-y-1.5">
            <Link href={`/inventory/${c.id}`} className="block rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3 hover:bg-emerald-500/10">
              <p className="font-medium text-slate-900">#{c.id} {c.cardName}</p>
              <p className="text-xs text-slate-600">
                {c.status === 'HOLDING' ? 'Holding' : c.status === 'SOLD' ? `Sold${c.disposal ? ` for ${money(c.disposal.proceeds)}` : ''}` : 'Traded away'}
                {' · '}{c.collection === 'PC' ? 'PC' : 'Business'} · cost {money(c.costBasis)}
                {num(c.currentValue) !== null ? ` · worth ${money(c.currentValue)}` : ''}
              </p>
            </Link>
            {photo && <SavePhoto key={photo.length} cardId={c.id} photo={photo} auto={lookup.matches.length === 1} />}
            </div>
          ))}
        </div>
      ) : (
        <AddCard draft={slabDraft(lookup, info)} photo={photo} />
      )}

      <Button className="w-full" onClick={onNext}><ScanLine size={16} /> Scan next card</Button>
    </div>
  );
}

/** The picture that will be saved, with another go at it. */
function PhotoTaken({ photo, onTake }: { photo: string | null; onTake: (image: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
      {photo && <img src={photo} alt="The photo you took" className="h-44 rounded-lg object-contain" />}
      <Button size="sm" variant="secondary" onClick={() => input.current?.click()}><Camera size={14} /> {photo ? 'Retake photo' : 'Take a photo'}</Button>
      <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; const image = f ? await fileToJpeg(f) : null; if (image) onTake(image); }} />
    </div>
  );
}

/** Keep the scanned photo on a card you already have. Saves by itself when the card has none yet. */
function SavePhoto({ cardId, photo, auto = false }: { cardId: number; photo: string; auto?: boolean }) {
  const { ready, photos } = usePhotos();
  const { mutate } = useSWRConfig();
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const tried = useRef(false);
  const has = photos.has(cardId);

  const save = useCallback(async () => {
    tried.current = true;
    setState('saving');
    setErr(null);
    try {
      await uploadCardPhoto(cardId, photo, has ? 'other' : 'front');
      setState('saved');
      await mutate('/api/ledger/photos');
    } catch (e) {
      setState('idle');
      setErr(e instanceof Error ? e.message : "Couldn't save the photo");
    }
  }, [cardId, photo, has, mutate]);

  useEffect(() => {
    if (auto && ready && !has && !tried.current) void save();
  }, [auto, ready, has, save]);

  if (state === 'saved') return <p className="text-xs text-emerald-700">Photo saved to #{cardId}.</p>;
  return (
    <div className="flex items-center gap-3">
      <Button size="sm" variant="secondary" loading={state === 'saving'} onClick={save}><Camera size={14} /> Save this photo to #{cardId}</Button>
      {err && <span className="text-xs text-red-700">{err}</span>}
    </div>
  );
}

function RawResult({ photo, read, onNext }: { photo: string; read: { info: RawCardInfo; matches: ApiCard[] } | null; onNext: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- local data URL */}
        <img src={photo} alt="The card you scanned" className="h-40 w-28 shrink-0 rounded-lg object-cover" />
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{read ? rawCardName(read.info) : 'Type in what it is'}</p>
          {read && <p className="mt-1 text-xs text-slate-600">Read from the photo, so check it.{!read.info.cardNumber && ' The card number wasn’t visible; it’s usually on the back.'}</p>}
        </div>
      </div>
      {read && read.matches.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-slate-800">Is it one of these?</p>
          {read.matches.map((c) => (
            <div key={c.id} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <Link href={`/inventory/${c.id}`} className="block text-sm font-medium text-slate-900 hover:text-brand-700">#{c.id} {c.cardName}</Link>
              <SavePhoto cardId={c.id} photo={photo} />
            </div>
          ))}
        </div>
      )}
      <AddCard draft={rawDraft(read?.info ?? null)} photo={photo} />
      <Button className="w-full" variant="secondary" onClick={onNext}><ScanLine size={16} /> Scan next card</Button>
    </div>
  );
}

/** What the scan filled in for a new card. */
interface Draft { name: string; title: string; fields: Record<string, string | null> }

const slabDraft = (lookup: Lookup, info: SlabInfo | null): Draft => ({
  name: info ? slabCardName(info) : `${lookup.company} ${lookup.cert}`,
  title: 'Not in your inventory. Add it?',
  fields: {
    gradedCert: lookup.cert,
    condition: info ? slabCondition(info) : lookup.company,
    subject: info?.subject ?? null,
    year: info?.year ?? null,
    setName: info?.set ?? null,
    number: info?.cardNumber ?? null,
    variation: info?.variety ?? null,
    population: info?.population != null ? String(info.population) : null,
  },
});

const rawDraft = (info: RawCardInfo | null): Draft => ({
  name: info ? rawCardName(info) : '',
  title: 'New card? Add it',
  fields: {
    condition: 'Raw',
    subject: info?.subject ?? null,
    year: info?.year ?? null,
    setName: info?.set ?? null,
    number: info?.cardNumber ?? null,
    variation: info?.variety ?? null,
  },
});

function AddCard({ draft, photo }: { draft: Draft; photo: string | null }) {
  const suggested = draft.name;
  const { mutate } = useSWRConfig();
  const [name, setName] = useState(suggested);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [value, setValue] = useState('');
  const [collection, setCollection] = useState<'BUSINESS' | 'PC'>('BUSINESS');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<ApiCard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (!touched) setName(suggested); }, [suggested, touched]);

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      const card = await api<ApiCard>('/api/ledger/cards', 'POST', {
        cardName: name.trim(),
        price: Number(price) || 0,
        currentValue: value ? Number(value) : null,
        collection,
        ...draft.fields,
      });
      setSaved(card);
      if (photo) {
        // The card is already saved; a failed photo mustn't look like a failed add.
        await uploadCardPhoto(card.id, photo).then(() => mutate('/api/ledger/photos'), (e) => setPhotoErr(e instanceof Error ? e.message : 'unknown error'));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add the card');
    } finally {
      setSaving(false);
    }
  }

  if (saved) {
    return (
      <Link href={`/inventory/${saved.id}`} className="block rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3">
        <p className="flex items-center gap-1.5 font-medium text-emerald-700"><CheckCircle2 size={16} /> Added #{saved.id}</p>
        <p className="text-sm text-slate-800">{saved.cardName}</p>
        <p className="text-xs text-slate-500">Tap to open it. Undo from Activity if needed.</p>
        {photoErr && <p className="mt-1 text-xs text-amber-700">The photo didn&apos;t save ({photoErr}). Add it from the card&apos;s page.</p>}
      </Link>
    );
  }

  const inputCls = 'block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400';
  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm font-semibold text-slate-800">{draft.title}</p>
      <label className="block space-y-1">
        <span className="text-xs text-slate-600">Card</span>
        <textarea rows={2} value={name} onChange={(e) => { setTouched(true); setName(e.target.value); }} className={inputCls} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className="text-xs text-slate-600">You paid</span>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$0" className={inputCls} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-slate-600">Worth (optional)</span>
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} placeholder="$" className={inputCls} />
        </label>
      </div>
      <div className="flex gap-2">
        {(['BUSINESS', 'PC'] as const).map((c) => (
          <button key={c} type="button" onClick={() => setCollection(c)}
            className={cn('flex-1 rounded-lg border px-3 py-1.5 text-sm font-medium', collection === c ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600')}>
            {c === 'BUSINESS' ? 'Business' : 'PC'}
          </button>
        ))}
      </div>
      {err && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700">{err}</p>}
      <Button className="w-full" loading={saving} disabled={!name.trim() || price === ''} onClick={save}>Add to inventory</Button>
      <p className="text-xs text-slate-500">Logged as a purchase today (a show is assigned automatically if you&apos;re at one). {draft.fields.gradedCert ? 'Saves the cert so the next scan finds it.' : photo ? 'The photo is saved with it.' : ''}</p>
    </div>
  );
}
