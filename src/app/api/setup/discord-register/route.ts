import { NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { envValue, serviceUserId } from '@/lib/serviceAuth';
import { registerDiscordCommands } from '@/services/discordRegister';

/** Settings → "Register Discord commands": refreshes the bot's slash commands with Vercel's env. Owner only. */
export async function POST() {
  const session = await getServerSession();
  const me = (session?.user as { id?: string } | undefined)?.id;
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (serviceUserId() !== me) return NextResponse.json({ error: 'Only the owner account (SERVICE_USER_ID) can do this' }, { status: 403 });

  const token = envValue('DISCORD_BOT_TOKEN');
  const appId = envValue('DISCORD_APPLICATION_ID');
  if (!token || !appId) {
    return NextResponse.json({ error: 'Add DISCORD_BOT_TOKEN and DISCORD_APPLICATION_ID in Vercel, redeploy, then try again.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ registered: await registerDiscordCommands(token, appId) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Registration failed' }, { status: 502 });
  }
}
