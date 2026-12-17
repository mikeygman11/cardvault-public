import { prisma } from '@/lib/prisma';
import { LedgerError } from './ledgerService';

/** Card photos, kept in the database (no extra storage account). The browser shrinks them first. */

const MAX_FULL = 900_000;
const MAX_THUMB = 60_000;
export const MAX_PER_CARD = 8;

/** Decode a JPEG data URL, checking it really is a JPEG and not too big. */
export function decodeJpeg(dataUrl: string, max: number): Buffer {
  const m = dataUrl.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  const buf = m ? Buffer.from(m[1], 'base64') : null;
  if (!buf || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new LedgerError('That photo is not a JPEG');
  if (buf.length > max) throw new LedgerError('That photo is too large', 413);
  return buf;
}

export async function addPhoto(userId: string, cardId: number, p: { side: string; image: string; thumb: string }) {
  const card = await prisma.inventoryCard.findFirst({ where: { id: cardId, userId }, select: { id: true } });
  if (!card) throw new LedgerError(`No card #${cardId}`, 404);
  if ((await prisma.cardPhoto.count({ where: { userId, cardId } })) >= MAX_PER_CARD) throw new LedgerError(`A card can have ${MAX_PER_CARD} photos. Delete one first.`);
  return prisma.cardPhoto.create({
    data: { userId, cardId, side: p.side, data: decodeJpeg(p.image, MAX_FULL), thumb: decodeJpeg(p.thumb, MAX_THUMB) },
    select: { id: true, cardId: true, side: true, createdAt: true },
  });
}
