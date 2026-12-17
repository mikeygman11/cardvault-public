import { prisma } from '@/lib/prisma';
import { parseCardLadder, type ClCollectionRow, type ClSoldRow } from '@/lib/ledger/cardLadder';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { detectCollection, reconcile, type ReconcileFile, type ReconcileItem } from '@/lib/ledger/reconcile';
import type { Collection } from '@/lib/ledger/types';
import { recordValues } from './valueHistory';
import { createCard, LedgerError, recordDisposal, write, type Ctx } from './ledgerService';

/**
 * Card Ladder reconciliation runs. Upload parses the day's exports and stores
 * them on a PENDING run; the diff is always recomputed against the CURRENT
 * ledger (so edits made after uploading are respected), and apply only acts
 * on selected items that still exist in that fresh diff.
 */

interface StoredFile {
  fileName: string;
  kind: 'collection' | 'sold';
  collection: Collection;
  detected: { guess: Collection; confidence: number; score: Record<Collection, number> };
  rows: (ClCollectionRow | ClSoldRow)[];
}

interface StoredDiff {
  files: StoredFile[];
}

type Upload = { fileName: string; text: string; collection?: Collection };

async function prepare(ctx: Ctx, uploads: Upload[]) {
  if (uploads.length === 0) throw new LedgerError('Choose at least one Card Ladder CSV');
  const ledger = await loadLedger(prisma, ctx.userId);
  const names = new Set<string>();
  const files: StoredFile[] = uploads.map((u) => {
    let fileName = u.fileName;
    for (let i = 2; names.has(fileName); i++) fileName = `${u.fileName} (${i})`;
    names.add(fileName);
    let parsed;
    try {
      parsed = parseCardLadder(u.text);
    } catch (e) {
      throw new LedgerError(`${u.fileName}: ${e instanceof Error ? e.message : 'could not read file'}`);
    }
    const detected = detectCollection(ledger, parsed.rows, { disposed: parsed.kind === 'sold' });
    return { fileName, kind: parsed.kind, collection: u.collection ?? detected.guess, detected, rows: parsed.rows };
  });
  const { summary } = diffFor(ledger, files);
  return { files, summary };
}

export async function previewRun(ctx: Ctx, uploads: Upload[]) {
  return (await prepare(ctx, uploads)).summary;
}

export async function createRun(ctx: Ctx, uploads: Upload[]) {
  const { files, summary } = await prepare(ctx, uploads);
  const run = await prisma.reconcileRun.create({
    data: {
      userId: ctx.userId,
      kind: files.map((f) => f.kind).join('+'),
      fileName: files.map((f) => f.fileName).join(', '),
      collection: files[0].collection,
      summary: summary as object,
      diff: { files } as unknown as object,
    },
  });
  // Keep today's values as history for the market models, whether or not the run is applied.
  for (const f of files) if (f.kind === 'collection' && !summary.duplicates.some(d => d.fileName === f.fileName)) {
    await recordValues(ctx.userId, f.rows as ClCollectionRow[], todayYmd());
  }
  return run.id;
}

function diffFor(ledger: Awaited<ReturnType<typeof loadLedger>>, files: StoredFile[]) {
  return reconcile(ledger, {
    collections: files.filter((f) => f.kind === 'collection') as ReconcileFile<ClCollectionRow>[],
    sold: files.filter((f) => f.kind === 'sold') as ReconcileFile<ClSoldRow>[],
  });
}

async function ownedRun(userId: string, id: number) {
  const run = await prisma.reconcileRun.findFirst({ where: { id, userId } });
  if (!run) throw new LedgerError('Reconcile run not found', 404);
  return run;
}

/** The run plus a diff computed fresh against the current ledger. */
export async function getRun(ctx: Ctx, id: number) {
  const run = await ownedRun(ctx.userId, id);
  const stored = run.diff as unknown as StoredDiff;
  const files = stored.files.map(({ rows, ...f }) => ({ ...f, rowCount: rows.length }));
  if (run.status !== 'PENDING') {
    return { id: run.id, status: run.status, createdAt: run.createdAt, appliedAt: run.appliedAt, files, summary: run.summary, applied: run.applied, items: [] as ReconcileItem[] };
  }
  const { items, summary, matches } = diffFor(await loadLedger(prisma, ctx.userId), stored.files);
  return { id: run.id, status: run.status, createdAt: run.createdAt, appliedAt: null, files, summary, applied: null, items, matches };
}

export async function setFileCollection(ctx: Ctx, id: number, fileName: string, collection: Collection) {
  const run = await ownedRun(ctx.userId, id);
  if (run.status !== 'PENDING') throw new LedgerError('This run was already applied or discarded');
  const stored = run.diff as unknown as StoredDiff;
  const f = stored.files.find((x) => x.fileName === fileName);
  if (!f) throw new LedgerError(`No file ${fileName} in this run`, 404);
  f.collection = collection;
  await prisma.reconcileRun.update({ where: { id }, data: { diff: stored as unknown as object } });
}

export async function discardRun(ctx: Ctx, id: number) {
  const run = await ownedRun(ctx.userId, id);
  if (run.status !== 'PENDING') throw new LedgerError('This run was already applied or discarded');
  await prisma.reconcileRun.update({ where: { id }, data: { status: 'DISCARDED' } });
}

export async function applyRun(ctx: Ctx, id: number, selectedIds: string[]) {
  const run = await ownedRun(ctx.userId, id);
  if (run.status !== 'PENDING') throw new LedgerError('This run was already applied or discarded');
  const stored = run.diff as unknown as StoredDiff;
  const { items, summary } = diffFor(await loadLedger(prisma, ctx.userId), stored.files);
  const wanted = new Set(selectedIds);
  const files = stored.files.filter(f => !summary.duplicates.some(d => d.fileName === f.fileName));
  if (new Set(files.map(f => f.kind + f.collection)).size !== files.length) {
    throw new LedgerError('Use one Collection and one Sold file per portfolio. Check the PC and Business choices.');
  }
  const chosen = items.filter((i) => wanted.has(i.id) && i.type !== 'missing' && i.type !== 'alreadyDisposed' && i.type !== 'review');
  if (summary.duplicates.length && selectedIds.some(id => !chosen.some(i => i.id === id))) {
    throw new LedgerError('Duplicate files were skipped. Refresh and review the updated list before applying.');
  }
  const skipped = selectedIds.length - chosen.length;

  const reconcileCtx: Ctx = { ...ctx, source: 'reconcile' };
  const result = await write(reconcileCtx, async (tx, batch) => {
    const done: Record<string, number> = {};
    const bump = (t: string) => (done[t] = (done[t] ?? 0) + 1);

    for (const item of chosen) {
      switch (item.type) {
        case 'add': {
          const r = item.row;
          await createCard(tx, batch, ctx.userId, {
            cardName: r.cardName, subject: r.subject, year: r.year, setName: r.setName, variation: r.variation,
            number: r.number, category: r.category, condition: r.condition, gradedCert: r.gradedCert,
            population: r.population, quantity: r.quantity, price: r.costBasis, currentValue: r.currentValue,
            date: r.dateAcquired ?? undefined, source: 'Card Ladder', collection: item.collection, notes: r.notes,
          });
          break;
        }
        case 'reprice': {
          const before = await tx.inventoryCard.findUniqueOrThrow({ where: { id: item.cardId } });
          const after = await tx.inventoryCard.update({ where: { id: item.cardId }, data: { currentValue: item.to } });
          await batch.log('InventoryCard', item.cardId, 'update', before, after, `Repriced ${item.label}: ${item.from ?? '—'} → ${item.to}`);
          break;
        }
        case 'field': {
          const before = await tx.inventoryCard.findUniqueOrThrow({ where: { id: item.cardId } });
          const after = await tx.inventoryCard.update({ where: { id: item.cardId }, data: { [item.field]: item.to } });
          await batch.log('InventoryCard', item.cardId, 'update', before, after, `Updated ${item.label} ${item.field}: ${item.from ?? '—'} → ${item.to}`);
          break;
        }
        case 'conflict': {
          const before = await tx.inventoryCard.findUniqueOrThrow({ where: { id: item.cardId } });
          const after = await tx.inventoryCard.update({ where: { id: item.cardId }, data: { collection: item.to } });
          await batch.log('InventoryCard', item.cardId, 'update', before, after, `Moved ${item.label} to ${item.to === 'PC' ? 'PC' : 'Business'} (matches Card Ladder)`);
          break;
        }
        case 'markSold':
          await recordDisposal(tx, batch, ctx.userId, item.cardId, {
            type: item.disposalType, price: item.sold.soldPrice, date: item.sold.dateSold ?? undefined,
            notes: item.sold.notes, venue: null,
          });
          break;
        case 'createSold': {
          const s = item.sold;
          const card = await createCard(tx, batch, ctx.userId, {
            cardName: s.cardName, subject: s.subject, year: s.year, setName: s.setName, variation: s.variation,
            number: s.number, category: s.category, condition: s.condition, gradedCert: s.gradedCert,
            population: s.population, quantity: s.quantity, price: s.costBasis,
            date: s.dateAcquired ?? undefined, source: 'Card Ladder', collection: item.collection, notes: s.notes,
          });
          await recordDisposal(tx, batch, ctx.userId, card.id, {
            type: item.disposalType, price: s.soldPrice, date: s.dateSold ?? undefined, notes: s.notes,
          });
          break;
        }
      }
      bump(item.type);
    }
    await tx.reconcileRun.update({
      where: { id },
      data: { status: 'APPLIED', diff: { files } as unknown as object, appliedAt: new Date(), batchId: batch.id, summary: summary as object, applied: { done, skipped, selected: selectedIds.length } },
    });
    return { done, skipped };
  });
  return result;
}

export async function listRuns(ctx: Ctx) {
  return prisma.reconcileRun.findMany({
    where: { userId: ctx.userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: { id: true, fileName: true, kind: true, status: true, summary: true, applied: true, createdAt: true, appliedAt: true },
  });
}
