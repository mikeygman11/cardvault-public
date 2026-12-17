import { NextResponse } from 'next/server';
import { getServerSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { envValue, serviceUserId } from '@/lib/serviceAuth';
import { connections } from '@/services/connections';
import { channelStatus } from '@/services/notify';
import { sheetsConfigProblems } from '@/services/googleSheets';

/**
 * Setup checklist for the Settings page: which features are configured.
 * Only says whether each setting is present (never its value), and only to
 * the owner account (SERVICE_USER_ID).
 */

interface Item {
  key: string;
  label: string;
  ok: boolean;
  /** What to do when it's missing. */
  fix?: string;
}

interface Group {
  title: string;
  items: Item[];
  note?: string;
}

const has = (k: string) => !!envValue(k);

async function githubTokenWorks(): Promise<boolean | null> {
  const repo = envValue('GITHUB_REPO');
  const token = envValue('GITHUB_TASK_TOKEN');
  if (!repo || !token) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues?per_page=1`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET() {
  const session = await getServerSession();
  const me = (session?.user as { id?: string } | undefined)?.id;
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const owner = serviceUserId();
  if (owner && owner !== me) return NextResponse.json({ error: 'Only the owner account can see setup' }, { status: 403 });

  const gh = await githubTokenWorks();
  const sheet = sheetsConfigProblems(me);
  const sync = await prisma.sheetSyncState.findUnique({ where: { userId: me }, select: { lastSyncedAt: true, lastError: true } });
  const lastSync = sync?.lastSyncedAt ?? null;

  const groups: Group[] = [
    {
      title: 'Account',
      items: [{ key: 'SERVICE_USER_ID', label: 'This account is the owner (SERVICE_USER_ID)', ok: owner === me, fix: `Set SERVICE_USER_ID in Vercel to ${me}` }],
    },
    {
      title: 'Discord bot',
      items: [
        { key: 'DISCORD_PUBLIC_KEY', label: 'Public key', ok: has('DISCORD_PUBLIC_KEY'), fix: 'Developer Portal → General Information → Public Key' },
        { key: 'DISCORD_APPLICATION_ID', label: 'Application ID', ok: has('DISCORD_APPLICATION_ID'), fix: 'Developer Portal → General Information → Application ID' },
        { key: 'DISCORD_BOT_TOKEN', label: 'Bot token (for the Register button)', ok: has('DISCORD_BOT_TOKEN'), fix: 'Developer Portal → Bot → Reset Token' },
        { key: 'DISCORD_ALLOWED_USER_IDS', label: 'Your Discord user ID is allowed', ok: has('DISCORD_ALLOWED_USER_IDS'), fix: 'Run any bot command: it replies with your ID. Put it in DISCORD_ALLOWED_USER_IDS.' },
      ],
    },
    {
      title: '/task: build features from Discord',
      items: [
        { key: 'GITHUB_REPO', label: 'GitHub repo', ok: has('GITHUB_REPO'), fix: 'GITHUB_REPO = owner/repository' },
        {
          key: 'GITHUB_TASK_TOKEN', label: gh === false ? 'GitHub token (GitHub rejected it)' : 'GitHub token can open issues', ok: gh === true,
          fix: gh === false ? 'Make a new fine-grained token: your repository only, Issues: Read and write' : 'Fine-grained token: your repository only, Issues: Read and write',
        },
      ],
      note: 'Also needed, on GitHub (can’t be checked from here): repository secret CLAUDE_CODE_OAUTH_TOKEN, optional DISCORD_AGENT_WEBHOOK, and Settings → Actions → "Read and write" + "Allow GitHub Actions to create pull requests".',
    },
    {
      title: 'Push to prod from Discord',
      items: [
        { key: 'GITHUB_SHIP_TOKEN', label: 'GitHub token that can merge', ok: has('GITHUB_SHIP_TOKEN'), fix: 'Fine-grained token: your repository only, Contents + Pull requests: Read and write, Checks: Read' },
        { key: 'DISCORD_CHANNEL_ID', label: 'Discord channel for messages', ok: has('DISCORD_CHANNEL_ID'), fix: 'Right-click the channel → Copy Channel ID. The bot must be able to post there.' },
      ],
      note: 'For the buttons, GitHub also needs repository secrets DISCORD_BOT_TOKEN and DISCORD_CHANNEL_ID.',
    },
    {
      title: 'Daily buy and sell report',
      items: [
        { key: 'CRON_SECRET', label: 'Runs by itself every morning', ok: has('CRON_SECRET'), fix: 'CRON_SECRET = any long random string' },
        { key: 'EBAY', label: 'eBay scan', ok: has('EBAY_APP_ID') && has('EBAY_CLIENT_SECRET'), fix: 'EBAY_APP_ID and EBAY_CLIENT_SECRET (production keys) from developer.ebay.com' },
        ...channelStatus().map((c) => ({ key: `REPORT_${c.channel}`, label: `Send by ${c.channel}`, ok: c.ready, fix: `Add ${c.needs.join(', ')}` })),
      ],
      note: 'Any one of Discord, email or text is enough. SETUP.md section 12 has the steps.',
    },
    {
      title: '/ask: questions from Discord',
      items: [{ key: 'SERVICE_READ_KEY', label: 'Read-only key', ok: has('SERVICE_READ_KEY'), fix: 'Any long random string; the same value goes in GitHub secret CARDVAULT_READ_KEY' }],
    },
    {
      title: 'Card scanner',
      items: [
        { key: 'PSA_API_KEY', label: 'PSA cert records + population', ok: has('PSA_API_KEY'), fix: 'Free token from psacard.com/publicapi (sign in → API access)' },
        { key: 'ANTHROPIC_API_KEY', label: 'Read slab labels and raw cards from a photo', ok: has('ANTHROPIC_API_KEY'), fix: 'API key from console.anthropic.com (pay-as-you-go, about a cent per photo)' },
      ],
      note: 'Barcode/QR scanning and finding the card in your inventory work without either key.',
    },
    {
      title: 'Google Sheet',
      items: [
        { key: 'GOOGLE', label: sheet.length ? `Sheet sync: ${sheet.join('; ')}` : 'Sheet sync configured', ok: sheet.length === 0 },
        { key: 'SHEET_LAST', label: lastSync ? `Last synced ${lastSync.toISOString().slice(0, 10)}` : 'Never synced', ok: !!lastSync && Date.now() - lastSync.getTime() < 2 * 86_400_000, fix: sync?.lastError ?? 'Open Inventory and tap Sync now. It shows what Google said.' },
        { key: 'SERVICE_API_KEY', label: 'Edits in the Sheet can reach the app right away', ok: has('SERVICE_API_KEY'), fix: 'SERVICE_API_KEY = any long random string, and the same value in the Sheet\'s Apps Script' },
        { key: 'SHEET_CRON', label: 'Syncs every night', ok: has('CRON_SECRET'), fix: 'CRON_SECRET = any long random string' },
      ],
    },
  ];

  return NextResponse.json({
    connections: connections(sheet, sync?.lastError ?? null),
    lastSync,
    live: !!process.env.VERCEL,
    groups,
    discordReady: has('DISCORD_BOT_TOKEN') && has('DISCORD_APPLICATION_ID'),
  });
}
