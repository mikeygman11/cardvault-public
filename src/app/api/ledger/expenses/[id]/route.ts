import { body, intParam, ledgerRoute } from '@/lib/ledger/api';
import { expenseSchema } from '@/lib/ledger/schemas';
import { deleteExpense, updateExpense } from '@/services/ledgerService';

export const PATCH = ledgerRoute(async (req, ctx, params) => updateExpense(ctx, intParam(params), await body(req, expenseSchema.partial())));

export const DELETE = ledgerRoute(async (_req, ctx, params) => deleteExpense(ctx, intParam(params)));
