import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { runAudit } from '@/lib/ledger/audit';
import { loadLedger } from '@/lib/ledger/db';
import { applyDisposalMoneyEdit } from '@/lib/ledger/rules';
import { LedgerError, write } from '@/services/ledgerService';

const schema = z.object({ key: z.string(), ids: z.array(z.number().int()).min(1).max(5000) });

/** Apply a check's safe automatic fix to the listed rows (only rows the check still flags). */
export const POST = ledgerRoute(async (req, ctx) => {
  const { key, ids } = await body(req, schema);
  const check = runAudit(await loadLedger(prisma, ctx.userId)).find((c) => c.key === key);
  if (!check?.fix) throw new LedgerError('That check has no automatic fix');
  const wanted = new Set(ids);
  const items = check.items.filter((i) => wanted.has(i.id));

  return write(ctx, async (tx, batch) => {
    for (const item of items) {
      const card = await tx.inventoryCard.findFirstOrThrow({ where: { id: item.cardId, userId: ctx.userId }, include: { disposal: true } });
      const d = card.disposal;
      if (check.fix === 'syncStatus' && d) {
        const { disposal: _d, ...before } = card;
        const after = await tx.inventoryCard.update({ where: { id: card.id }, data: { status: d.type === 'SALE' ? 'SOLD' : 'TRADED' } });
        await batch.log('InventoryCard', card.id, 'update', before, after, `Audit fix: set #${card.id} status from its sale record`);
      } else if ((check.fix === 'recomputePl' || check.fix === 'syncDisposalCost') && d) {
        const m = applyDisposalMoneyEdit(
          { type: d.type, proceeds: Number(d.proceeds), costBasis: Number(d.costBasis), cashPaid: d.cashPaid && Number(d.cashPaid), cashReceived: d.cashReceived && Number(d.cashReceived) },
          check.fix === 'syncDisposalCost' ? { costBasis: Number(card.costBasis) } : { proceeds: Number(d.proceeds) }
        );
        const after = await tx.disposal.update({ where: { id: d.id }, data: { costBasis: m.costBasis, realizedPl: m.realizedPl } });
        await batch.log('Disposal', d.id, 'update', d, after, `Audit fix (${check.title}) for #${card.id}`);
      }
    }
    return { fixed: items.length };
  });
});
