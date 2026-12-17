import { NextRequest, NextResponse } from 'next/server';
import { serviceUserId } from '@/lib/serviceAuth';
import { runDailyReport } from '@/services/dailyReport';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

/** Every morning (vercel.json crons): build the buy/sell report and send it. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = serviceUserId();
  if (!userId) return NextResponse.json({ error: 'SERVICE_USER_ID not set' }, { status: 500 });
  const { report, sent } = await runDailyReport(userId, { send: true });
  return NextResponse.json({ date: report.date, deals: report.deals.length, sell: report.sell.length, sent });
}
