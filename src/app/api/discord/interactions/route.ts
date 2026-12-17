import { NextRequest, NextResponse } from 'next/server';
import {
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  verifyKey,
} from 'discord-interactions';
import { waitUntil } from '@vercel/functions';
import { handleCommand } from '@/services/discordCommands';
import { parseShipId, shipPr, ShipError } from '@/services/shipPr';
import { envValue, serviceUserId } from '@/lib/serviceAuth';

export const maxDuration = 60;

/**
 * Discord HTTP Interactions endpoint (set as the "Interactions Endpoint URL"
 * in the Discord Developer Portal). Discord requires a reply within 3s, but
 * add/remove/sync also rewrite the Google Sheet, which can take longer — so
 * every command is ACKed with a deferred response immediately, and the real
 * reply is sent as a follow-up edit once the work finishes. waitUntil keeps
 * the Vercel function alive after the ACK is returned.
 *
 * Every command acts on SERVICE_USER_ID's collection, so only Discord users
 * listed in DISCORD_ALLOWED_USER_IDS may run them, and replies are ephemeral
 * (visible only to the invoker) since they contain financial figures.
 */
function isAllowed(discordUserId: string | undefined): boolean {
  const allowed = (envValue('DISCORD_ALLOWED_USER_IDS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return !!discordUserId && allowed.includes(discordUserId);
}

export async function POST(request: NextRequest) {
  const publicKey = envValue('DISCORD_PUBLIC_KEY');
  const appId = envValue('DISCORD_APPLICATION_ID');
  const userId = serviceUserId();
  if (!publicKey || !appId || !userId) {
    return NextResponse.json({ error: 'Discord bot not configured' }, { status: 500 });
  }

  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  const rawBody = await request.text();

  if (!signature || !timestamp || !(await verifyKey(rawBody, signature, timestamp, publicKey))) {
    return NextResponse.json({ error: 'Invalid request signature' }, { status: 401 });
  }

  const interaction = JSON.parse(rawBody);

  if (interaction.type === InteractionType.PING) {
    return NextResponse.json({ type: InteractionResponseType.PONG });
  }

  const isButton = interaction.type === InteractionType.MESSAGE_COMPONENT;
  if (!isButton && interaction.type !== InteractionType.APPLICATION_COMMAND) {
    return NextResponse.json({ error: 'Unsupported interaction type' }, { status: 400 });
  }

  const invokerId: string | undefined = interaction.member?.user?.id ?? interaction.user?.id;
  if (!isAllowed(invokerId)) {
    return NextResponse.json({
      type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
      data: {
        content: `You're not authorized to manage this collection. If this is your bot, add your Discord user ID ${invokerId ?? '(unknown)'} to DISCORD_ALLOWED_USER_IDS in Vercel and redeploy.`,
        flags: InteractionResponseFlags.EPHEMERAL,
      },
    });
  }

  if (isButton) return handleButton(appId, interaction);

  waitUntil(
    handleCommand(userId, interaction.data)
      .catch((error) => {
        console.error('[discord/interactions] command error:', error);
        return 'Something went wrong handling that command.';
      })
      .then((content) =>
        fetch(
          `https://discord.com/api/v10/webhooks/${appId}/${interaction.token}/messages/@original`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: content.slice(0, 2000) }),
          }
        )
      )
      .then((res) => {
        if (!res.ok) console.error(`[discord/interactions] follow-up failed: ${res.status}`);
      })
      .catch((error) => console.error('[discord/interactions] follow-up error:', error))
  );

  return NextResponse.json({
    type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
    data: { flags: InteractionResponseFlags.EPHEMERAL },
  });
}

interface ButtonInteraction { token: string; data: { custom_id: string }; message?: { content?: string } }

/** "Push to prod" / "Not yet" under the agent's message. The answer is written into that message. */
function handleButton(appId: string, interaction: ButtonInteraction) {
  const before = (interaction.message?.content ?? '').replace(/\n\*\*Push it to prod\?\*\*$/, '').slice(0, 1400);
  const button = parseShipId(interaction.data.custom_id);
  if (!button) {
    return NextResponse.json({ type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE, data: { content: 'That button is out of date.', flags: InteractionResponseFlags.EPHEMERAL } });
  }
  if (button.action === 'hold' || !button.sha) {
    return NextResponse.json({
      type: InteractionResponseType.UPDATE_MESSAGE,
      data: { content: `${before}\n**On hold.** When you're ready: /ship pr:${button.pr}. To change it, comment \`@claude ...\` on the pull request.`, components: [] },
    });
  }
  waitUntil(
    shipPr(button.pr, button.sha)
      .then((text) => ({ content: `${before}\n${text}`, components: [] as unknown[] }))
      .catch((e) => {
        if (!(e instanceof ShipError)) console.error('[discord/interactions] ship error:', e);
        // Buttons stay, so it can be tried again.
        return { content: `${before}\n**Not pushed.** ${e instanceof ShipError ? e.message : 'Something went wrong. Merge it on GitHub instead.'}` };
      })
      .then((body) =>
        fetch(`https://discord.com/api/v10/webhooks/${appId}/${interaction.token}/messages/@original`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }),
        })
      )
      .then((res) => {
        if (!res.ok) console.error(`[discord/interactions] button follow-up failed: ${res.status}`);
      })
      .catch((e) => console.error('[discord/interactions] button follow-up error:', e))
  );
  return NextResponse.json({ type: InteractionResponseType.DEFERRED_UPDATE_MESSAGE });
}
