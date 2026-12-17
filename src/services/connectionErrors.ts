/**
 * Plain-language reasons for a failed message. Pure: takes what the provider
 * answered, returns what the owner should do about it.
 */
export type ErrorChannel = 'discord' | 'email' | 'text';

function parse(body: string): { code?: number; message: string } {
  try {
    const j = JSON.parse(body) as { code?: unknown; message?: unknown };
    return { code: Number(j.code) || undefined, message: typeof j.message === 'string' ? j.message : '' };
  } catch {
    return { message: body };
  }
}

const TEXT_CODES: Record<number, string> = {
  20003: 'Twilio rejected the sign-in. Copy the Account SID and Auth Token again from the Twilio console home page.',
  21211: 'REPORT_PHONE_TO is not a phone number Twilio can read. Write it like +15551234567.',
  21212: 'TWILIO_FROM is not a phone number Twilio can read. Write it like +15551234567.',
  21408: 'Your Twilio account is not allowed to text that country. Turn it on under Messaging → Settings → Geo permissions.',
  21606: 'TWILIO_FROM is not a number on your Twilio account that can text. Copy it from Phone Numbers → Active numbers.',
  21608: 'Your Twilio account is still a trial, so it can only text numbers you verified. Verify your phone under Phone Numbers → Verified Caller IDs, or upgrade.',
  21610: 'Your phone replied STOP to this number earlier. Text START to it, then try again.',
  21659: 'TWILIO_FROM is not a number on your Twilio account. Copy it from Phone Numbers → Active numbers.',
  30003: 'The phone was off or out of reach.',
  30005: 'REPORT_PHONE_TO is not a working number.',
  30006: 'REPORT_PHONE_TO is a landline or cannot get texts.',
  30007: 'The phone company blocked the text as spam.',
  30032: 'Your toll-free number is not verified yet. Submit it under Messaging → Regulatory compliance.',
  30034: 'US phone companies blocked it because your Twilio number is not registered. Register it under Messaging → Regulatory compliance → A2P 10DLC. Approval can take days.',
};

/** Twilio's number for what went wrong, in words. */
export const textErrorCode = (code: number): string => TEXT_CODES[code] ?? `Twilio error ${code}. Look it up at twilio.com/docs/api/errors/${code}.`;

export function explainSendError(channel: ErrorChannel, status: number, body: string): string {
  const { code, message } = parse(body);
  const raw = `${status}${message ? `: ${message.slice(0, 160)}` : ''}`;

  if (status === 429) return 'Too many messages at once. Wait a minute and try again.';
  if (status >= 500) return `${{ discord: 'Discord', email: 'Resend', text: 'Twilio' }[channel]} is having trouble (${status}). Try again later.`;

  if (channel === 'discord') {
    if (code === 10015 || code === 50027) return 'That webhook was deleted or copied wrong. Make a new one (Edit Channel → Integrations → Webhooks) and update DISCORD_REPORT_WEBHOOK.';
    if (status === 401) return 'Discord rejected the bot token. Reset it (Developer Portal → Bot → Reset Token) and update DISCORD_BOT_TOKEN.';
    if (code === 10003) return 'Discord can’t find that channel. Right-click the channel → Copy Channel ID, and update DISCORD_CHANNEL_ID.';
    if (code === 50001) return 'The bot can’t see that channel. Invite the bot to your server, and if the channel is private, add the bot to it.';
    if (code === 50013 || status === 403) return 'The bot isn’t allowed to post there. Give it Send Messages in that channel.';
    return `Discord said ${raw}`;
  }
  if (channel === 'email') {
    if (/only send testing emails/i.test(message)) return 'Until you verify a domain, Resend only sends to the address you signed up with. Set REPORT_EMAIL_TO to that address.';
    if (/domain is not verified/i.test(message)) return 'The address in REPORT_EMAIL_FROM is on a domain Resend hasn’t verified. Remove REPORT_EMAIL_FROM, or verify the domain.';
    if (status === 401 || /api key/i.test(message)) return 'Resend rejected the key. Make a new one (resend.com → API Keys) and update RESEND_API_KEY.';
    return `Resend said ${raw}`;
  }
  if (code) return TEXT_CODES[code] ?? `Twilio said ${raw}`;
  if (status === 401) return TEXT_CODES[20003];
  return `Twilio said ${raw}`;
}
