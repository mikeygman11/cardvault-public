import { COMMAND_DEFINITIONS } from './discordCommandDefinitions';

/**
 * Register (or refresh) the bot's slash commands globally. Used by the
 * Settings page button (with Vercel's env) and by
 * `npm run discord:register-commands` (with .env).
 */
export async function registerDiscordCommands(token: string, appId: string): Promise<string[]> {
  const res = await fetch(`https://discord.com/api/v10/applications/${appId}/commands`, {
    method: 'PUT',
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(COMMAND_DEFINITIONS),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    if (res.status === 401) throw new Error('Discord rejected the bot token (DISCORD_BOT_TOKEN). Reset it in the Developer Portal → Bot, then update it.');
    if (res.status === 404 || res.status === 403) throw new Error(`Discord refused (${res.status}): check DISCORD_APPLICATION_ID matches the bot's app.`);
    throw new Error(`Discord registration failed (${res.status}): ${detail}`);
  }
  const registered = (await res.json()) as { name: string }[];
  return registered.map((c) => c.name);
}
