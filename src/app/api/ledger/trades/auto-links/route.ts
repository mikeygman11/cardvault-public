import { ledgerRoute } from '@/lib/ledger/api';
import { clearAutoLinks, countAutoLinks } from '@/services/ledgerService';

/** How many received cards are still linked by the backfill script's guesses. */
export const GET = ledgerRoute(async (_req, ctx) => countAutoLinks(ctx.userId));

/** Remove those automatic links (one undoable batch). Links you made yourself are kept. */
export const POST = ledgerRoute(async (_req, ctx) => clearAutoLinks(ctx));
