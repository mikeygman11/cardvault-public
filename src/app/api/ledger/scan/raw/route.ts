import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { rawMatches } from '@/lib/ledger/slab';
import { LabelError, readRawCard } from '@/services/slabLabel';

const schema = z.object({ image: z.string().max(6_000_000).regex(/^data:image\/jpeg;base64,/, 'Send a JPEG photo') });

/** POST { image } → what an ungraded card is, and which of your ungraded cards it could be. */
export const POST = ledgerRoute(async (req, ctx) => {
  const { image } = await body(req, schema);
  try {
    const info = await readRawCard(image.slice(image.indexOf(',') + 1), 'image/jpeg');
    const held = await prisma.inventoryCard.findMany({ where: { userId: ctx.userId, status: 'HOLDING', gradedCert: null } });
    return { info, matches: rawMatches(info, held) };
  } catch (e) {
    if (e instanceof LabelError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
