import { timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Read an id/key from the environment, forgiving how it was pasted into
 * Vercel: surrounding whitespace, quotes or backticks are stripped.
 */
export function envValue(name: string): string | undefined {
  // Previews use their own users and never call the owner's live integrations.
  if (process.env.VERCEL_ENV === 'preview') return undefined;
  const v = process.env[name]?.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  return v ? v : undefined;
}

export const serviceUserId = () => envValue('SERVICE_USER_ID');

export type ServiceAuthResult =
  | { ok: true; userId: string }
  | { ok: false; response: NextResponse };

function safeCompare(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/**
 * Auth for non-browser callers (Discord bot, Sheets sync, scripts) that have
 * no NextAuth session cookie. A single shared bearer token bound to one
 * designated user — this app is personal single-user use in practice; see
 * SETUP.md for how SERVICE_API_KEY / SERVICE_USER_ID get set.
 *
 * With `allowReadKey`, SERVICE_READ_KEY is accepted too, for GET/HEAD only:
 * the question-answering agent reads the ledger with it and can never write.
 */
export function requireServiceAuth(request: NextRequest, opts: { allowReadKey?: boolean } = {}): ServiceAuthResult {
  const expected = envValue('SERVICE_API_KEY');
  const readKey = opts.allowReadKey ? envValue('SERVICE_READ_KEY') : undefined;
  const userId = serviceUserId();

  if ((!expected && !readKey) || !userId) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Service auth not configured' }, { status: 500 }),
    };
  }

  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (token && expected && safeCompare(token, expected)) return { ok: true, userId };
  if (token && readKey && safeCompare(token, readKey)) {
    if (request.method === 'GET' || request.method === 'HEAD') return { ok: true, userId };
    return { ok: false, response: NextResponse.json({ error: 'This key is read-only' }, { status: 403 }) };
  }
  return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
}
