import { prisma } from '@/lib/prisma';
import { parseCardLadder, type ClCollectionRow } from '@/lib/ledger/cardLadder';
import { valueKey } from '@/lib/ledger/cardMarket';
import { fromYmd } from '@/lib/ledger/db';
import type { Ymd } from '@/lib/ledger/types';
import { LedgerError } from './ledgerService';

/** Remember what Card Ladder said each card was worth on a date: the history the market models learn from. */
export async function recordValues(userId: string, rows: ClCollectionRow[], date: Ymd): Promise<number> {
  const byKey = new Map(rows.filter((r) => r.currentValue !== null && r.currentValue > 0).map((r) => [valueKey(r), r]));
  if (!byKey.size) return 0;
  const keys = Array.from(byKey.keys());
  const day = fromYmd(date);
  // Last upload of the day wins.
  await prisma.$transaction([
    prisma.cardValuePoint.deleteMany({ where: { userId, date: day, key: { in: keys } } }),
    prisma.cardValuePoint.createMany({
      data: keys.map((key) => { const r = byKey.get(key)!; return { userId, key, cardName: r.cardName, subject: r.subject, category: r.category, date: day, value: r.currentValue! }; }),
      skipDuplicates: true,
    }),
  ]);
  return keys.length;
}

/** Backfill from old exports. Each file's date is when it was downloaded. */
export async function importHistory(userId: string, files: { name: string; text: string; date: Ymd }[]) {
  const out: { name: string; date: Ymd; cards: number; note: string | null }[] = [];
  for (const f of [...files].sort((a, b) => a.date.localeCompare(b.date))) {
    try {
      const p = parseCardLadder(f.text);
      if (p.kind !== 'collection') { out.push({ name: f.name, date: f.date, cards: 0, note: 'Sold list: no values in it' }); continue; }
      out.push({ name: f.name, date: f.date, cards: await recordValues(userId, p.rows, f.date), note: null });
    } catch (e) {
      out.push({ name: f.name, date: f.date, cards: 0, note: e instanceof Error ? e.message : 'could not read' });
    }
  }
  if (out.every((x) => x.cards === 0)) throw new LedgerError(`No card values found. ${out[0]?.note ?? ''}`);
  return out;
}
