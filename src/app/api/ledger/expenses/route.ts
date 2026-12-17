import { prisma } from '@/lib/prisma';
import { body, ledgerRoute } from '@/lib/ledger/api';
import { expenseSchema } from '@/lib/ledger/schemas';
import { addExpense } from '@/services/ledgerService';

export const GET = ledgerRoute(async (_req, ctx) =>
  prisma.expense.findMany({
    where: { userId: ctx.userId },
    include: { show: { select: { id: true, name: true } } },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
  })
);

export const POST = ledgerRoute(async (req, ctx) => addExpense(ctx, await body(req, expenseSchema)));
