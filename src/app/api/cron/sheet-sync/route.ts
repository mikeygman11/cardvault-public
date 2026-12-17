import { NextRequest, NextResponse } from 'next/server';
import { serviceUserId } from '@/lib/serviceAuth';
import { syncLedgerToSheet } from '@/services/googleSheets';

/**
 * Nightly safety-net sync (vercel.json crons), so edits made in the Sheet are
 * picked up even on days nothing changes in the app. Vercel sends
 * `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userId = serviceUserId();
  if (!userId) return NextResponse.json({ error: 'SERVICE_USER_ID not set' }, { status: 500 });
  return NextResponse.json(await syncLedgerToSheet(userId));
}
