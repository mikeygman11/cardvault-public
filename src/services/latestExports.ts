import { prisma } from '@/lib/prisma';
import type { ClCollectionRow, ClSoldRow } from '@/lib/ledger/cardLadder';
import { latestByPortfolio } from '@/lib/ledger/soldStats';
import { uniqueExports } from '@/lib/ledger/reconcile';

type Rows = { sold: ClSoldRow; collection: ClCollectionRow };

export async function latestExports<K extends keyof Rows>(userId: string, kind: K) {
  const runs = await prisma.reconcileRun.findMany({
    where: { userId, status: 'APPLIED', kind: { contains: kind } },
    orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }], select: { id: true, summary: true },
  });
  const selected = latestByPortfolio(runs, kind);
  if (!selected.size) return [];
  const sources = await prisma.reconcileRun.findMany({
    where: { userId, status: 'APPLIED', id: { in: Array.from(new Set(selected.values())) } },
    select: { id: true, diff: true },
  });
  type File = { fileName: string; kind: K; collection: string; rows: Rows[K][] };
  const files = sources.flatMap(r => {
    const diff = r.diff as { files?: File[] } | null;
    return (diff?.files ?? []).filter(f => f.kind === kind && selected.get(f.collection) === r.id);
  });
  return uniqueExports(files).unique;
}
