import { envValue } from '@/lib/serviceAuth';
import { explainSendError, textErrorCode } from './connectionErrors';

/**
 * Send a message to the owner by Discord, email and text. Each channel is
 * optional and independent: whatever is configured gets the message, and the
 * result says what happened on each. Only ever sends to the owner's own
 * addresses, which live in environment variables.
 */

export type Channel = 'discord' | 'email' | 'text';
export interface SendResult { channel: Channel; state: 'sent' | 'off' | 'failed'; detail: string }
export interface Message {
  subject: string;
  /** Full report, plain text. */
  text: string;
  html: string;
  /** One or two lines for a text message. */
  short: string;
}

const CONFIG: Record<Channel, string[]> = {
  discord: ['DISCORD_BOT_TOKEN', 'DISCORD_CHANNEL_ID'],
  email: ['RESEND_API_KEY', 'REPORT_EMAIL_TO'],
  text: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'REPORT_PHONE_TO'],
};
const missing = (c: Channel) => CONFIG[c].filter((k) => !envValue(k));
const reportHook = () => envValue('DISCORD_REPORT_WEBHOOK');

export function channelStatus(): { channel: Channel; ready: boolean; needs: string[] }[] {
  return (['discord', 'email', 'text'] as const).map((channel) => {
    const needs = channel === 'discord' && reportHook() ? [] : missing(channel);
    return { channel, ready: needs.length === 0, needs };
  });
}

class SendError extends Error {}

async function post(channel: Channel, url: string, headers: Record<string, string>, body: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(12_000) });
  } catch {
    // The URL can be a secret (a webhook), so never repeat the error text.
    throw new SendError('Could not reach the service. Check the address or try again.');
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new SendError(explainSendError(channel, res.status, text));
  return text;
}

const senders: Record<Channel, (m: Message) => Promise<string>> = {
  async discord(m) {
    const content = `**${m.subject}**\n${m.text}`.slice(0, 1950);
    const body = JSON.stringify({ content, allowed_mentions: { parse: [] }, flags: 4 }); // 4 = no link previews
    const hook = reportHook();
    if (hook) return post('discord', hook, { 'Content-Type': 'application/json' }, body);
    return post('discord', `https://discord.com/api/v10/channels/${envValue('DISCORD_CHANNEL_ID')}/messages`, { 'Content-Type': 'application/json', Authorization: `Bot ${envValue('DISCORD_BOT_TOKEN')}` }, body);
  },
  email: (m) =>
    post('email', 'https://api.resend.com/emails', { 'Content-Type': 'application/json', Authorization: `Bearer ${envValue('RESEND_API_KEY')}` },
      JSON.stringify({ from: envValue('REPORT_EMAIL_FROM') ?? 'CardVault <onboarding@resend.dev>', to: [envValue('REPORT_EMAIL_TO')], subject: m.subject, text: m.text, html: m.html })),
  text: (m) => {
    const sid = envValue('TWILIO_ACCOUNT_SID')!;
    const auth = Buffer.from(`${sid}:${envValue('TWILIO_AUTH_TOKEN')}`).toString('base64');
    return post('text', `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${auth}` },
      new URLSearchParams({ To: envValue('REPORT_PHONE_TO')!, From: envValue('TWILIO_FROM')!, Body: m.short.slice(0, 480) }).toString());
  },
};

const why = (e: unknown) => (e instanceof SendError ? e.message : 'Something went wrong sending it.');

export async function sendAll(m: Message): Promise<SendResult[]> {
  return Promise.all(
    channelStatus().map(async ({ channel, ready, needs }): Promise<SendResult> => {
      if (!ready) return { channel, state: 'off', detail: `Add ${needs.join(', ')}` };
      try {
        await senders[channel](m);
        return { channel, state: 'sent', detail: '' };
      } catch (e) {
        return { channel, state: 'failed', detail: why(e) };
      }
    })
  );
}

/**
 * Twilio says yes before the phone company does: a text from an unregistered
 * US number is accepted, then dropped. Look again until it settles.
 */
async function textOutcome(created: string, waitMs: number): Promise<SendResult> {
  const base = { channel: 'text' as const };
  const sid = envValue('TWILIO_ACCOUNT_SID')!;
  const auth = Buffer.from(`${sid}:${envValue('TWILIO_AUTH_TOKEN')}`).toString('base64');
  let id: string | undefined;
  try { id = JSON.parse(created).sid; } catch { /* no id: can't follow up */ }
  for (let i = 0; id && i < 5; i++) {
    await new Promise((r) => setTimeout(r, waitMs));
    const m = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages/${id}.json`, { headers: { Authorization: `Basic ${auth}` }, cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null) as { status?: string; error_code?: number | null } | null;
    if (m?.status === 'delivered') return { ...base, state: 'sent', detail: 'Delivered to your phone.' };
    if (m?.status === 'failed' || m?.status === 'undelivered') return { ...base, state: 'failed', detail: m.error_code ? textErrorCode(m.error_code) : 'Twilio could not deliver it.' };
  }
  return { ...base, state: 'sent', detail: 'Twilio accepted it. If nothing arrives in a minute, check the message log in Twilio.' };
}

/** Send one test message on one channel, and say what happened. */
export async function sendTest(channel: Channel, waitMs = 2_000): Promise<SendResult> {
  const status = channelStatus().find((c) => c.channel === channel)!;
  if (!status.ready) return { channel, state: 'off', detail: `Add ${status.needs.join(', ')} first.` };
  const text = 'This is a test from your card app. It works.';
  try {
    const answer = await senders[channel]({ subject: 'Card app test', text, html: `<p>${text}</p>`, short: text });
    if (channel === 'text') return await textOutcome(answer, waitMs);
    return { channel, state: 'sent', detail: channel === 'discord' ? 'Sent. Look in your Discord channel.' : 'Sent. Look in your inbox, and in spam the first time.' };
  } catch (e) {
    return { channel, state: 'failed', detail: why(e) };
  }
}
