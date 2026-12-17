import { NextResponse } from 'next/server';
import { z } from 'zod';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { LabelError, readSlabLabel } from '@/services/slabLabel';

const schema = z.object({
  /** data: URL or bare base64 of a JPEG/PNG/WebP photo (the Scan page shrinks it to ~1600px first). */
  image: z.string().min(100).max(6_000_000),
});

/** POST { image } → what the slab's label says (company, cert, year, set, player, #, variety, grade). */
export const POST = ledgerRoute(async (req) => {
  const { image } = await body(req, schema);
  const m = image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  const mediaType = (m?.[1] ?? 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp';
  const data = m?.[2] ?? image;
  try {
    return { label: await readSlabLabel(data, mediaType) };
  } catch (e) {
    if (e instanceof LabelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
