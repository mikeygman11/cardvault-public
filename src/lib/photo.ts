/** Browser-side photo shrinking, so uploads are quick on show wifi and small in the database. */

export function shrink(source: CanvasImageSource, w: number, h: number, maxSide: number, quality: number): string {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

export async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** The two sizes the app stores. */
export async function cardPhoto(src: string): Promise<{ image: string; thumb: string }> {
  const img = await loadImage(src);
  const [w, h] = [img.naturalWidth, img.naturalHeight];
  return { image: shrink(img, w, h, 1200, 0.8), thumb: shrink(img, w, h, 240, 0.75) };
}

export async function uploadCardPhoto(cardId: number, src: string, side: 'front' | 'back' | 'other' = 'front') {
  const body = JSON.stringify({ side, ...(await cardPhoto(src)) });
  const res = await fetch(`/api/ledger/cards/${cardId}/photos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? "Couldn't save the photo");
}
