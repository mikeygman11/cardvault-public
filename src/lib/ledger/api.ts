import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSession } from '@/lib/auth';
import { requireServiceAuth } from '@/lib/serviceAuth';
import { LedgerError, type Ctx } from '@/services/ledgerService';

/**
 * Shared wrapper for /api/ledger/* routes. A request is authorized by EITHER
 * the browser session (source "web") OR the service bearer token (source
 * "service" — the Discord bot, scripts, scheduled Card Ladder uploads). The
 * read-only SERVICE_READ_KEY works here for GET requests only.
 * Maps zod and LedgerError failures to clean JSON responses.
 */
type Params = Record<string, string>;
type Handler = (req: NextRequest, ctx: Ctx, params: Params) => Promise<unknown>;

export async function resolveCtx(req: NextRequest): Promise<Ctx | NextResponse> {
  if (req.headers.get('authorization')?.startsWith('Bearer ')) {
    const auth = requireServiceAuth(req, { allowReadKey: true });
    return auth.ok ? { userId: auth.userId, source: 'service' } : auth.response;
  }
  const session = await getServerSession();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return { userId, source: 'web' };
}

export function ledgerRoute(handler: Handler) {
  return async (req: NextRequest, { params }: { params: Params } = { params: {} }) => {
    const ctx = await resolveCtx(req);
    if (ctx instanceof NextResponse) return ctx;
    try {
      const result = await handler(req, ctx, params ?? {});
      return result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json({ error: error.errors.map((e) => `${e.path.join('.') || 'input'}: ${e.message}`).join('; ') }, { status: 400 });
      }
      if (error instanceof LedgerError) return NextResponse.json({ error: error.message }, { status: error.status });
      console.error(`[ledger] ${req.method} ${req.nextUrl.pathname} failed:`, error);
      return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
    }
  };
}

export const intParam = (params: Params, key = 'id') => {
  const n = Number(params[key]);
  if (!Number.isInteger(n)) throw new LedgerError(`Invalid ${key}`);
  return n;
};

export async function body<T extends z.ZodTypeAny>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new LedgerError('Request body must be JSON');
  }
  return schema.parse(json);
}
