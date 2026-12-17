import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSession } from '@/lib/auth';
import { serviceUserId } from '@/lib/serviceAuth';
import { testCommands } from '@/services/connections';
import { sendTest } from '@/services/notify';

export const maxDuration = 30;

const schema = z.object({ channel: z.enum(['discord', 'commands', 'email', 'text']) });

/** Settings → "Send a test". Goes only to the owner's own addresses, so only the owner can press it. */
export async function POST(req: Request) {
  const session = await getServerSession();
  const me = (session?.user as { id?: string } | undefined)?.id;
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (serviceUserId() !== me) return NextResponse.json({ error: 'Only the owner account (SERVICE_USER_ID) can do this' }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Unknown channel' }, { status: 400 });

  const { channel } = parsed.data;
  if (channel !== 'commands') return NextResponse.json(await sendTest(channel));
  return NextResponse.json(await testCommands(process.env.NEXTAUTH_URL ?? new URL(req.url).origin));
}
