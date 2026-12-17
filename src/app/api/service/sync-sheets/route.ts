import { NextRequest, NextResponse } from 'next/server';
import { requireServiceAuth } from '@/lib/serviceAuth';
import { syncLedgerToSheet } from '@/services/googleSheets';

/**
 * Two-way Sheet sync for scripts: the Apps Script trigger in the Sheet (so
 * edits there land within seconds), or a manual run. Returns the outcome.
 */
export async function POST(request: NextRequest) {
  const auth = requireServiceAuth(request);
  if (!auth.ok) return auth.response;
  const result = await syncLedgerToSheet(auth.userId);
  return NextResponse.json(result, { status: result.status === 'error' ? 502 : 200 });
}
