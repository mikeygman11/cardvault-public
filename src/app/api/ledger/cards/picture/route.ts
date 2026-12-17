import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { pictureByText, pictureFor, searchText, type Picture } from '@/lib/ledger/suggest';
import { LedgerError } from '@/services/ledgerService';
import { searchActiveListings } from '@/services/ebayBrowse';

const DAY = 86_400;
const cache = new Map<string, { at: number; data: Picture | null }>();

/**
 * A picture for a card you haven't photographed: an eBay listing of the same
 * card. ?id=123 for one of yours, ?q=2018 Topps Update Soto PSA 10 for one you
 * typed in (that also says what sellers ask). Read-only, nothing is saved.
 */
export const GET = ledgerRoute(async (req, ctx) => {
  const id = Number(req.nextUrl.searchParams.get('id')) || null;
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 120);
  if (!id && q.length < 6) throw new LedgerError('Pass id or q');
  const key = id ? `${ctx.userId}:${id}` : `q:${q.toLowerCase()}`;
  const hit = cache.get(key);
  let data = hit && Date.now() - hit.at < DAY * 1000 ? hit.data : undefined;
  if (data === undefined) {
    if (id) {
      const c = await prisma.inventoryCard.findFirst({ where: { id, userId: ctx.userId } });
      if (!c) throw new LedgerError('No such card', 404);
      const comp = {
        key: '', cardName: c.cardName, subject: c.subject, year: c.year, setName: c.setName, number: c.number,
        variation: c.variation, condition: c.condition, value: 0, valueDate: '',
      };
      const look = async (condition: string | null) => pictureFor(comp, await searchActiveListings(searchText({ ...comp, condition }), { limit: 50 }));
      // Cards typed in by hand (a trade, /buy) only have a name.
      data = c.number && c.subject ? (await look(c.condition)) ?? (await look(null)) : pictureByText(c.cardName, await searchActiveListings(c.cardName.slice(0, 95), { limit: 50 }));
    } else {
      data = pictureByText(q, await searchActiveListings(q, { limit: 50 }));
    }
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: Date.now(), data });
  }
  return NextResponse.json(data, { headers: { 'Cache-Control': `private, max-age=${data ? 7 * DAY : DAY / 4}` } });
});
