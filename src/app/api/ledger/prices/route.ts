import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { loadLedger } from '@/lib/ledger/db';
import { priceSummary } from '@/services/prices';

/** The price model learned from the owner's sales, and how well it tested. Read-only. */
export const GET = ledgerRoute(async (_req, ctx) => priceSummary(ctx.userId, await loadLedger(prisma, ctx.userId)));
