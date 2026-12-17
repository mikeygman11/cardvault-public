import { envValue } from '@/lib/serviceAuth';
import { channelStatus, type Channel } from './notify';

/**
 * The connections shown at the top of Settings: what each is for, and exactly
 * what's missing and where to get it. Names of settings only, never values.
 */
export type ConnectionKey = 'sheet' | 'commands' | Channel;

export interface Connection {
  key: ConnectionKey;
  title: string;
  does: string;
  ready: boolean;
  /** Settings still to add, in the order to do them. */
  missing: { name: string; where: string }[];
  /** Something is set but wrong. */
  problem?: string;
  /** Good to know before starting. */
  tip?: string;
  link?: { href: string; label: string };
}

const WHERE: Record<string, string> = {
  DISCORD_REPORT_WEBHOOK: 'In Discord, on the channel you want: Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL.',
  RESEND_API_KEY: 'Make a free account at resend.com with the email you want the reports at, then API Keys → Create.',
  REPORT_EMAIL_TO: 'That same email address.',
  TWILIO_ACCOUNT_SID: 'On the Twilio console home page.',
  TWILIO_AUTH_TOKEN: 'On the Twilio console home page, next to the SID.',
  TWILIO_FROM: 'The number you buy in Twilio, like +15551234567.',
  REPORT_PHONE_TO: 'Your own phone number, like +15551234567.',
  DISCORD_APPLICATION_ID: 'Discord Developer Portal → your app → General Information → Application ID.',
  DISCORD_PUBLIC_KEY: 'Discord Developer Portal → your app → General Information → Public Key.',
  DISCORD_BOT_TOKEN: 'Discord Developer Portal → your app → Bot → Reset Token.',
  DISCORD_ALLOWED_USER_IDS: 'Your Discord user ID: turn on Developer Mode (Settings → Advanced), right-click your name → Copy User ID.',
  GOOGLE_SERVICE_ACCOUNT_JSON: 'The whole key file Google gave you, from { to }.',
  GOOGLE_SHEET_ID: 'The part of the Sheet’s address between /d/ and /edit.',
  SERVICE_USER_ID: 'Your account ID in this app (shown under All settings below).',
};
const need = (names: string[]) => names.map((name) => ({ name, where: WHERE[name] ?? '' }));
const unset = (names: string[]) => names.filter((n) => !envValue(n));

export function connections(sheetProblems: string[], sheetError: string | null): Connection[] {
  const ready = (c: Channel) => channelStatus().find((s) => s.channel === c)!;
  const hasGoogleKey = !!envValue('GOOGLE_SERVICE_ACCOUNT_JSON') || (!!envValue('GOOGLE_SERVICE_ACCOUNT_EMAIL') && !!envValue('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY'));
  const sheetMissing = [...(hasGoogleKey ? [] : ['GOOGLE_SERVICE_ACCOUNT_JSON']), ...unset(['GOOGLE_SHEET_ID', 'SERVICE_USER_ID'])];
  const commandsMissing = unset(['DISCORD_APPLICATION_ID', 'DISCORD_PUBLIC_KEY', 'DISCORD_BOT_TOKEN', 'DISCORD_ALLOWED_USER_IDS']);
  const sheetProblem = sheetMissing.length ? undefined : sheetProblems[0] ?? sheetError ?? undefined;
  const sheetId = envValue('GOOGLE_SHEET_ID');

  return [
    {
      key: 'sheet', title: 'Google Sheet', does: 'Keeps your Sheet and the app the same, both ways.',
      ready: !sheetMissing.length && !sheetProblem, missing: need(sheetMissing), problem: sheetProblem,
      ...(sheetId && { link: { href: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`, label: 'Open the Sheet' } }),
    },
    {
      key: 'discord', title: 'Discord messages', does: 'Sends your daily buy and sell list to a Discord channel.',
      ready: ready('discord').ready, missing: ready('discord').ready ? [] : need(['DISCORD_REPORT_WEBHOOK']),
      tip: 'The easiest way to get alerts on your phone: free, one setting, and the Discord app buzzes.',
    },
    {
      key: 'commands', title: 'Discord commands', does: 'Lets you type /buy, /sell, /find and the rest in Discord.',
      ready: !commandsMissing.length, missing: need(commandsMissing),
      link: { href: 'https://discord.com/developers/applications', label: 'Discord Developer Portal' },
    },
    {
      key: 'email', title: 'Email', does: 'Emails you the daily buy and sell list.',
      ready: ready('email').ready, missing: need(ready('email').needs),
      link: { href: 'https://resend.com', label: 'resend.com' },
    },
    {
      key: 'text', title: 'Text messages', does: 'Texts you a short version of the daily list.',
      ready: ready('text').ready, missing: need(ready('text').needs),
      tip: 'Costs money, and US phone companies block texts until your number is registered, which can take days. Discord alerts do the same job for free.',
      link: { href: 'https://console.twilio.com', label: 'Twilio console' },
    },
  ];
}

interface DiscordApp { id?: string; name?: string; interactions_endpoint_url?: string | null }

/** What the Discord app looks like from Discord's side, turned into the first thing to fix. Pure. */
export function commandProblem(app: DiscordApp, appId: string, siteUrl: string, commandCount: number): string | null {
  if (app.id !== appId) return `The bot token belongs to a different Discord app${app.name ? ` (${app.name})` : ''} than DISCORD_APPLICATION_ID. Copy both from the same app.`;
  const wanted = `${siteUrl.replace(/\/$/, '')}/api/discord/interactions`;
  if (!app.interactions_endpoint_url) return `Discord doesn’t know where to send commands. In the Developer Portal → General Information, set Interactions Endpoint URL to ${wanted}`;
  if (app.interactions_endpoint_url !== wanted) return `Discord is sending commands to ${app.interactions_endpoint_url}. If this is your live site, change Interactions Endpoint URL to ${wanted}`;
  if (!commandCount) return 'The commands aren’t registered yet. Press Register commands.';
  return null;
}

/** Ask Discord whether the bot is set up right. Reads only. */
export async function testCommands(siteUrl: string): Promise<{ state: 'sent' | 'off' | 'failed'; detail: string }> {
  const token = envValue('DISCORD_BOT_TOKEN');
  const appId = envValue('DISCORD_APPLICATION_ID');
  if (!token || !appId) return { state: 'off', detail: 'Add the settings above first.' };
  const get = (path: string) => fetch(`https://discord.com/api/v10${path}`, { headers: { Authorization: `Bot ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  try {
    const app = await get('/applications/@me');
    if (app.status === 401) return { state: 'failed', detail: 'Discord rejected the bot token. Reset it (Developer Portal → Bot → Reset Token) and update DISCORD_BOT_TOKEN.' };
    if (!app.ok) return { state: 'failed', detail: `Discord said ${app.status}. Try again in a minute.` };
    const list = await get(`/applications/${appId}/commands`);
    const count = list.ok ? ((await list.json()) as unknown[]).length : 0;
    const problem = commandProblem((await app.json()) as DiscordApp, appId, siteUrl, count);
    return problem ? { state: 'failed', detail: problem } : { state: 'sent', detail: `Discord is connected, with ${count} commands. Type / in Discord to use them.` };
  } catch {
    return { state: 'failed', detail: 'Could not reach Discord. Try again.' };
  }
}
