import { z } from 'zod';
import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { addPhoto } from '@/services/photos';

const schema = z.object({ side: z.enum(['front', 'back', 'other']).default('front'), image: z.string().max(1_400_000), thumb: z.string().max(100_000) });

/** Add a photo: { side, image, thumb } as JPEG data URLs. */
export const POST = ledgerRoute(async (req, ctx, params) => {
  const p = await body(req, schema);
  return addPhoto(ctx.userId, intParam(params), { side: p.side ?? 'front', image: p.image, thumb: p.thumb });
});
