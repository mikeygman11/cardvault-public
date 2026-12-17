import { prisma } from '@/lib/prisma';
import { forecast, readMarket, type MarketRead, type ValuePoint } from '@/lib/ledger/cardMarket';
import { fromYmd, loadLedger, todayYmd, toYmd } from '@/lib/ledger/db';
import { holdings } from '@/lib/ledger/metrics';
import { outlooks, type Outlook, cardsToHunt, dealsFor, playerIdeas, searchText, sellIdeas, title, type Deal, type PlayerIdea, type SellIdea } from '@/lib/ledger/suggest';
import type { Ymd } from '@/lib/ledger/types';
import { searchActiveListings } from './ebayBrowse';
import { sendAll, type Message, type SendResult } from './notify';

/**
 * The daily buy/sell report: reads the ledger and Card Ladder value history,
 * scans eBay's live listings, saves one report per day, and sends it.
 * Suggestions only: nothing here buys, sells or changes a card.
 */

export interface Report {
  date: Ymd;
  portfolio: { business: ReturnType<typeof holdings>; pc: ReturnType<typeof holdings> };
  market: MarketRead;
  valuesAsOf: Ymd | null;
  sell: SellIdea[];
  players: PlayerIdea[];
  outlook?: Outlook[];
  deals: Deal[];
  ebay: { configured: boolean; searched: number; listings: number };
}

export async function valuePoints(userId: string): Promise<ValuePoint[]> {
  const rows = await prisma.cardValuePoint.findMany({ where: { userId }, orderBy: { date: 'asc' } });
  return rows.map((r) => ({ key: r.key, cardName: r.cardName, subject: r.subject, category: r.category, date: toYmd(r.date), value: Number(r.value) }));
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export async function buildReport(userId: string, opts: { ebay?: boolean } = {}): Promise<Report> {
  const [ledger, points, targets, snoozes] = await Promise.all([
    loadLedger(prisma, userId),
    valuePoints(userId),
    prisma.buyTarget.findMany({ where: { userId, active: true } }),
    prisma.dismissal.findMany({ where: { userId, kind: 'sell-idea' } }),
  ]);
  const today = todayYmd();
  const market = readMarket(points);
  const age = daysOld(market.to, today);
  const predictions = age !== null && age >= 0 && age <= 10 ? forecast(points, market) : new Map<string, number>();
  const outlook = outlooks(ledger, predictions);
  const players = playerIdeas(ledger, market, 10, outlook);
  const sell = sellIdeas({ ledger, today, market, forecast: predictions, snoozed: new Set(snoozes.map((s) => Number(s.ref))) }).slice(0, 15);

  const deals: Deal[] = [];
  const configured = process.env.VERCEL_ENV !== 'preview' && !!process.env.EBAY_APP_ID && !!process.env.EBAY_CLIENT_SECRET;
  let searched = 0;
  let listings = 0;
  if (configured && opts.ebay !== false) {
    const latest = new Map<string, { value: number; date: string }>();
    for (const p of points) if (p.date <= today && daysOld(p.date, today)! <= 10) latest.set(p.key, { value: p.value, date: p.date });
    const hunted = await pool(cardsToHunt(ledger, latest, players, 60, predictions), 10, async (c) => {
      const found = await searchActiveListings(searchText(c), { limit: 50 });
      searched++;
      listings += found.length;
      return dealsFor(c, found);
    });
    const wanted = await pool(targets, 6, async (t): Promise<Deal[]> => {
      const found = await searchActiveListings(t.query, { limit: 50 });
      searched++;
      listings += found.length;
      const must = t.query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
      return found
        .filter((l) => l.price <= Number(t.maxPrice) && must.every((w) => l.title.toLowerCase().includes(w)))
        .map((l) => ({
          listingId: l.externalId, title: l.title, price: l.price, url: l.url, imageUrl: l.imageUrl, auction: l.isAuction, value: null, valueDate: null,
          discount: null, ceiling: Number(t.maxPrice), why: `Matches your watch "${t.query}" under $${Number(t.maxPrice)}.`,
        }));
    });
    const seen = new Set<string>();
    for (const d of [...wanted.flat(), ...hunted.flat()]) {
      const id = d.listingId ?? d.url ?? d.title;
      if (!seen.has(id)) deals.push(d);
      seen.add(id);
    }
  }

  return {
    date: today,
    portfolio: { business: holdings(ledger, 'BUSINESS'), pc: holdings(ledger, 'PC') },
    market, valuesAsOf: market.to, sell, players, outlook, deals: deals.sort((a, b) => Number(b.value === null) - Number(a.value === null) || (b.discount ?? 0) - (a.discount ?? 0)).slice(0, 20), ebay: { configured, searched, listings },
  };
}

export async function runDailyReport(userId: string, opts: { send?: boolean } = {}): Promise<{ report: Report; sent: SendResult[] | null }> {
  const report = await buildReport(userId);
  const sent = opts.send ? await sendAll(formatReport(report)) : null;
  const data = JSON.parse(JSON.stringify(report));
  await prisma.dailyReport.upsert({
    where: { userId_date: { userId, date: fromYmd(report.date) } },
    create: { userId, date: fromYmd(report.date), data, ...(sent && { sent: sent as unknown as object }) },
    update: { data, ...(sent && { sent: sent as unknown as object }) },
  });
  return { report, sent };
}

const $ = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const daysOld = (d: Ymd | null, today: Ymd) => (d ? Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000) : null);

export function formatReport(r: Report): Message {
  const link = `${(process.env.NEXTAUTH_URL ?? '').replace(/\/$/, '')}/today#predictions`;
  const worth = r.portfolio.business.value + r.portfolio.pc.value;
  const old = daysOld(r.valuesAsOf, r.date);
  const stale = old !== null && old > 10 ? `Card Ladder values are ${old} days old. Upload a fresh export for better picks.` : null;
  const buy = r.deals.slice(0, 5).map((d) => ({ head: `${d.title.slice(0, 90)}: ${$(d.price)}${d.auction ? ' (auction)' : ''}`, why: d.why, url: d.url }));
  const sell = r.sell.slice(0, 5).map((s) => ({ head: `#${s.cardId} ${s.cardName.slice(0, 90)}`, why: `${s.action}. ${s.reasons.slice(0, 2).join('. ')}.`, url: null as string | null }));
  const players = r.players.slice(0, 5).map((p) => title(p.name)).join(', ');
  const outlook = r.outlook?.slice(0, 4).map(g => title(g.name) + ' ' + (g.change * 100).toFixed(1) + '% (' + g.count + ' cards)').join(', ');
  const market = r.market.regime ? `Your cards' market: ${r.market.regime.label.toLowerCase()} (through ${r.market.to}).` : '';

  const text = [
    `Cards worth ${$(worth)} (business ${$(r.portfolio.business.value)}, PC ${$(r.portfolio.pc.value)}). ${market}`,
    stale,
    outlook ? 'Estimated change by next export - ' + outlook : null,
    '',
    '**Buy**',
    ...(buy.length ? buy.map((b) => `• ${b.head}\n  ${b.why}${b.url ? `\n  <${b.url.split('?')[0]}>` : ''}`) : [r.ebay.configured ? `No listing cleared the bar today (${r.ebay.searched} searches).` : 'eBay scanning is off: add the eBay keys.']),
    players ? `Players that work for you: ${players}` : null,
    '',
    '**Sell**',
    ...(sell.length ? sell.map((s) => `• ${s.head}\n  ${s.why}`) : ['Nothing stands out today.']),
    '',
    `Full report: ${link}`,
  ].filter((x) => x !== null).join('\n');

  const li = (x: { head: string; why: string; url: string | null }) =>
    `<li style="margin:0 0 12px"><b>${x.url ? `<a href="${esc(x.url)}" style="color:#b45309">${esc(x.head)}</a>` : esc(x.head)}</b><br><span style="color:#555">${esc(x.why)}</span></li>`;
  const html = `<div style="font:15px/1.5 system-ui,sans-serif;max-width:600px;color:#1a1a1a">
<p>${esc(`Cards worth ${$(worth)}. ${market}`)}</p>${stale ? `<p style="color:#b45309">${esc(stale)}</p>` : ''}
<h3>Buy</h3>${buy.length ? `<ul style="padding-left:18px">${buy.map(li).join('')}</ul>` : '<p>No listing cleared the bar today.</p>'}${players ? `<p>Players that work for you: ${esc(players)}</p>` : ''}
${outlook ? '<p>Estimated change by next export - ' + esc(outlook) + '</p>' : ''}
<h3>Sell</h3>${sell.length ? `<ul style="padding-left:18px">${sell.map(li).join('')}</ul>` : '<p>Nothing stands out today.</p>'}
<p><a href="${esc(link)}" style="color:#b45309">Open the full report</a></p></div>`;

  return {
    subject: `Card report ${r.date}: ${r.deals.length} to buy, ${r.sell.length} to sell`,
    text, html,
    short: `Cards ${$(worth)}. ${buy.length ? `Buy: ${buy[0].head.slice(0, 110)}. ` : 'No buys today. '}${sell.length ? `Sell: ${sell[0].head.slice(0, 90)}. ` : ''}${link}`,
  };
}
