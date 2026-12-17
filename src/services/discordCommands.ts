import { prisma } from '@/lib/prisma';
import { runAudit } from '@/lib/ledger/audit';
import { DEFAULT_INCOME_TAX_RATE, DEFAULT_SALES_TAX_RATE } from '@/lib/ledger/constants';
import { loadLedger, todayYmd } from '@/lib/ledger/db';
import { breakdown, holdings, monthDetail, netSpend, plByMonth, plSummary, showPl, showTally, type GroupBy } from '@/lib/ledger/metrics';
import { buyLotSchema, cardPatchSchema, disposalPatchSchema } from '@/lib/ledger/schemas';
import { textMatches } from '@/lib/ledger/search';
import { showCashFlow } from '@/lib/ledger/shows';
import { incomeTaxEstimate, quarterOf, salesTaxForQuarter } from '@/lib/ledger/tax';
import type { Collection, Ledger } from '@/lib/ledger/types';
import * as ledger from './ledgerService';
import { syncLedgerToSheet } from './googleSheets';
import { formatReport, runDailyReport } from './dailyReport';
import { ShipError, shipPr } from './shipPr';
import { AgentTaskError, createAgentTask } from './agentTasks';

/**
 * Discord slash commands (ported from the card_pl bot). Every command acts on
 * SERVICE_USER_ID's ledger through the same services as the web app, logged
 * with source "discord".
 */

export interface DiscordOption {
  name: string;
  value?: string | number | boolean;
}

export interface DiscordCommandData {
  name: string;
  options?: DiscordOption[];
}

const $ = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const coll = (c: Collection) => (c === 'PC' ? 'PC' : 'Business');
const appUrl = (path: string) => `${(process.env.NEXTAUTH_URL ?? '').replace(/\/$/, '')}${path}`;

/** "Name | qty | weight", separated by ; or new lines (Discord options are one line). */
export function parseLotCards(s: string): { name: string; quantity: number; weight?: number }[] {
  return s.split(/[;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const [name, qty, weight] = x.split('|').map((p) => p.trim());
    return { name, quantity: qty ? Number(qty) : 1, ...(weight && { weight: Number(weight) }) };
  });
}

async function disposalFor(userId: string, cardId: number) {
  const d = await prisma.disposal.findFirst({ where: { userId, cardId }, select: { id: true } });
  if (!d) throw new ledger.LedgerError(`Card #${cardId} hasn't been sold or traded.`);
  return d.id;
}

async function startCash(userId: string) {
  const rows = await prisma.showCash.findMany({ where: { userId }, select: { showId: true, startCash: true } });
  return new Map(rows.map((r) => [r.showId, r.startCash === null ? null : Number(r.startCash)]));
}

/** Sales, profit and cash for a show, the same numbers as the Shows page. */
function showNumbers(l: Ledger, showId: number, start: number | null | undefined) {
  const p = showPl(l, showId)!;
  const c = showCashFlow(l, showId);
  const change = c.in - c.out;
  return { p, c, profit: p.realizedPl - p.expenses, cash: start == null ? `cash change ${$(change)}` : `cash left ${$(start + change)}` };
}

export async function handleCommand(userId: string, data: DiscordCommandData): Promise<string> {
  const ctx: ledger.Ctx = { userId, source: 'discord' };
  const o = new Map((data.options ?? []).map((x) => [x.name, x.value]));
  const str = (k: string) => (o.get(k) === undefined || o.get(k) === '' ? undefined : String(o.get(k)));
  const num = (k: string) => (o.get(k) === undefined ? undefined : Number(o.get(k)));
  const col = (k: string) => (str(k) === 'PC' || str(k) === 'BUSINESS' ? (str(k) as Collection) : undefined);

  try {
    switch (data.name) {
      case 'buy': {
        const c = await ledger.buy(ctx, {
          cardName: str('card')!, price: num('price')!, quantity: num('qty'), date: str('date_str'), source: str('source'),
          paymentMethod: str('payment_method'), collection: col('collection'), currentValue: num('value'), notes: str('notes'),
        });
        return `Logged **#${c.id}** ${c.cardName} for **${$(Number(c.costBasis))}** (${coll(c.collection)}).`;
      }

      case 'buy_lot': {
        const input = buyLotSchema.parse({
          total: num('total_price'), allocation: str('allocation') ?? 'EVEN', lines: parseLotCards(str('cards') ?? ''), date: str('date_str'),
          source: str('source'), paymentMethod: str('payment_method'), collection: col('collection'), notes: str('notes'),
        });
        if (input.allocation === 'WEIGHTED' && input.lines.some((x) => !x.weight)) return 'For a weighted split, give every card a weight: `name | qty | weight; name | qty | weight`.';
        const { cards } = await ledger.buyLot(ctx, input);
        return [`Logged a lot of ${cards.length} for **${$(input.total)}**:`, ...cards.slice(0, 25).map((c) => `- **#${c.id}** ${c.cardName}: ${$(Number(c.costBasis))}`), cards.length > 25 ? `...and ${cards.length - 25} more` : ''].filter(Boolean).join('\n');
      }

      case 'edit_sale': {
        const field = str('field')!;
        const raw = str('value')!;
        const numeric = ['proceeds', 'salesTax', 'cashPaid', 'cashReceived'].includes(field);
        const patch = disposalPatchSchema.parse({ [field]: numeric ? Number(raw.replace(/[$,]/g, '')) : raw });
        const d = await ledger.updateDisposal(ctx, await disposalFor(userId, num('card_id')!), patch);
        return `Updated the ${d.type === 'SALE' ? 'sale' : 'trade'} of **#${num('card_id')}**: ${field} → ${raw}. P&L is now **${$(Number(d.realizedPl))}**.`;
      }

      case 'reclassify': {
        const type = str('as') === 'TRADE' ? 'TRADE' : 'SALE';
        const id = await disposalFor(userId, num('card_id')!);
        const d = await ledger.updateDisposal(ctx, id, {
          type, ...(num('cash_paid') !== undefined && { cashPaid: num('cash_paid') }), ...(num('cash_received') !== undefined && { cashReceived: num('cash_received') }),
        });
        const tradeId = type === 'TRADE' ? (await prisma.disposal.findUnique({ where: { id }, select: { tradeId: true } }))?.tradeId : null;
        return type === 'TRADE'
          ? `**#${num('card_id')}** is now a trade, so no sales tax. Pair what you got: ${appUrl(tradeId ? `/trades?trade=${tradeId}` : '/trades?filter=unlinked')}`
          : `**#${num('card_id')}** is now a cash sale for **${$(Number(d.proceeds))}**.`;
      }

      case 'reclassify_acquisition': {
        const to = str('as') === 'TRADE_IN' ? 'TRADE_IN' : 'PURCHASE';
        const c = await ledger.updateCard(ctx, num('card_id')!, { acquisitionType: to });
        return `**#${c.id}** ${c.cardName} is now marked as ${to === 'TRADE_IN' ? 'received in a trade, so it no longer counts as cash spent' : 'bought with cash'}.`;
      }

      case 'sell': {
        const { disposal: d, card } = await ledger.sell(ctx, num('card_id')!, {
          price: num('price')!, date: str('date_str'), buyer: str('buyer'), venue: str('venue'), paymentMethod: str('payment_method'),
          salesTax: num('sales_tax'), taxRemittedBy: str('tax_remitted_by') as 'PLATFORM' | 'ME' | undefined, notes: str('notes'),
        });
        const pl = Number(d.realizedPl);
        const tax = d.salesTax ? ` (+ ${$(Number(d.salesTax))} sales tax, remitted by ${d.taxRemittedBy === 'PLATFORM' ? 'Platform' : 'Me'})` : '';
        return `Sold **#${card.id}** ${card.cardName}${d.venue ? ` at **${d.venue}**` : ''} for **${$(Number(d.proceeds))}**${tax} (basis ${$(Number(d.costBasis))}) — realized **${$(pl)}** (${pl >= 0 ? 'up' : 'down'}).`;
      }

      case 'trade': {
        const r = await ledger.trade(ctx, num('card_id')!, {
          receivedCard: str('received_card')!, receivedValue: num('received_value')!, cashPaid: num('cash_paid'), cashReceived: num('cash_received'),
          date: str('date_str'), counterparty: str('counterparty'), venue: str('venue'), paymentMethod: str('payment_method'), notes: str('notes'),
        });
        return (
          `Traded away **#${r.card.id}** ${r.card.cardName} (basis ${$(Number(r.disposal.costBasis))}) — realized **${$(Number(r.disposal.realizedPl))}**.\n` +
          `Flagged as a TRADE (not a cash sale), excluded from sales tax.\n` +
          `New card in inventory: **#${r.received.id}** ${r.received.cardName} at basis ${$(Number(r.received.costBasis))}.`
        );
      }

      case 'expense': {
        const e = await ledger.addExpense(ctx, {
          description: str('description'), amount: num('amount')!, category: str('category'), date: str('date_str'), paymentMethod: str('payment_method'),
        });
        return `Logged expense **#${e.id}**: ${e.description ?? e.category} — **${$(Number(e.amount))}**.`;
      }

      case 'reprice': {
        const c = await ledger.reprice(ctx, num('card_id')!, num('value')!);
        return `**#${c.id}** ${c.cardName} now valued at **${$(Number(c.currentValue))}** (basis ${$(Number(c.costBasis))}).`;
      }

      case 'edit': {
        const field = str('field')!;
        const raw = str('value')!;
        const numeric = ['costBasis', 'currentValue', 'quantity'].includes(field);
        const patch = cardPatchSchema.parse({ [field]: numeric ? Number(raw) : raw });
        const c = await ledger.updateCard(ctx, num('card_id')!, patch);
        return `Updated **#${c.id}** ${c.cardName}: ${field} → ${raw}.`;
      }

      case 'move': {
        const to = col('to')!;
        const { moved } = await ledger.moveCollection(ctx, [num('card_id')!], to);
        return moved ? `Moved **#${num('card_id')}** to **${coll(to)}**.` : `#${num('card_id')} is already in ${coll(to)}.`;
      }

      case 'inventory':
      case 'find': {
        const q = str('search');
        const cards = await prisma.inventoryCard.findMany({
          where: {
            userId,
            ...(data.name === 'inventory' && { status: 'HOLDING' }),
            ...(col('collection') && { collection: col('collection') }),
            ...(q && { OR: [{ cardName: { contains: q, mode: 'insensitive' } }, { subject: { contains: q, mode: 'insensitive' } }, { gradedCert: q }] }),
          },
          orderBy: [{ dateAcquired: 'desc' }, { id: 'desc' }],
          take: 20,
        });
        if (cards.length === 0) return 'No cards match.';
        const lines = cards.map((c) => {
          const status = data.name === 'find' ? ` **[${c.status.toLowerCase()}]**` : '';
          const v = c.currentValue === null ? '' : `, value ${$(Number(c.currentValue))}`;
          return `#${c.id} — ${c.cardName} [${coll(c.collection)}]${status} (basis ${$(Number(c.costBasis))}${v})`;
        });
        let head = '';
        if (data.name === 'inventory') {
          const h = holdings(await loadLedger(prisma, userId), col('collection'));
          head = `**${h.n} cards held, ${$(h.basis)} cost basis, ${$(h.value)} market value.** Showing ${cards.length}:\n`;
        }
        return `${head}${lines.join('\n')}\n${appUrl(`/inventory${q ? `?q=${encodeURIComponent(q)}` : ''}`)}`;
      }

      case 'card': {
        const c = await prisma.inventoryCard.findFirst({ where: { id: num('card_id')!, userId }, include: { disposal: true } });
        if (!c) return `No card #${num('card_id')}.`;
        const d = c.disposal;
        return [
          `**#${c.id} ${c.cardName}** — ${c.status.toLowerCase()}, ${coll(c.collection)}`,
          `Acquired ${c.dateAcquired?.toISOString().slice(0, 10) ?? '?'} via ${c.acquisitionType === 'TRADE_IN' ? 'trade' : 'purchase'}${c.source ? ` (${c.source})` : ''} — basis ${$(Number(c.costBasis))}`,
          c.currentValue !== null ? `Current value ${$(Number(c.currentValue))}` : 'No current value',
          c.condition ? `Condition ${c.condition}${c.gradedCert ? `, cert ${c.gradedCert}` : ''}` : '',
          d ? `${d.type === 'SALE' ? 'Sold' : 'Traded'} ${d.date.toISOString().slice(0, 10)} for ${$(Number(d.proceeds))} → P&L **${$(Number(d.realizedPl))}**${d.venue ? ` at ${d.venue}` : ''}` : '',
          c.notes ? `Notes: ${c.notes}` : '',
          appUrl(`/inventory/${c.id}`),
        ].filter(Boolean).join('\n');
      }

      case 'pl': {
        const y = String(num('year') ?? new Date().getFullYear());
        const s = plSummary(await loadLedger(prisma, userId), { year: y, collection: col('collection') });
        const scope = col('collection') ? ` (${coll(col('collection')!)})` : '';
        return [
          `**P&L for ${y}${scope}**`,
          `- Cash sales (taxable): ${s.sales.n} txns, ${$(s.sales.proceeds)} − ${$(s.sales.basis)} = **${$(s.sales.pl)}**`,
          `- Trades (FMV-based): ${s.trades.n} txns, ${$(s.trades.proceeds)} − ${$(s.trades.basis)} = **${$(s.trades.pl)}**`,
          `- Purchases: ${s.purchases.n} cards, ${$(s.purchases.basis)}`,
          `- Expenses: ${$(s.expenses)}`,
          `**Net realized: ${$(s.realizedPl)}** · **after expenses: ${$(s.netAfterExpenses)}**`,
          `Holding ${s.holdings.n} cards: ${$(s.holdings.basis)} cost, ${$(s.holdings.value)} value (unrealized ${$(s.holdings.unrealized)}).`,
          appUrl(`/pnl?year=${y}`),
        ].join('\n');
      }

      case 'pl_by_month': {
        const y = String(num('year') ?? new Date().getFullYear());
        const l = await loadLedger(prisma, userId);
        const m = num('month');
        if (m) {
          const ym = `${y}-${String(m).padStart(2, '0')}`;
          const d = monthDetail(l, ym);
          return [
            `**${ym}**`,
            `- Cash sales: ${d.sales.n}, ${$(d.sales.proceeds)} → P&L ${$(d.sales.pl)}`,
            `- Trades: ${d.trades.n}, ${$(d.trades.proceeds)} → P&L ${$(d.trades.pl)}`,
            `- Purchases: ${d.purchases.n}, ${$(d.purchases.basis)} · Expenses: ${$(d.expenses)}`,
            `**Realized ${$(d.realizedPl)}** · net cash flow ${$(d.netCash)}`,
          ].join('\n');
        }
        const rows = plByMonth(l, { year: y });
        if (rows.length === 0) return `No sales or trades in ${y}.`;
        return [`**P&L by month, ${y}**`, ...rows.map((r) => `${r.month}: ${r.n} txns, ${$(r.proceeds)} proceeds → **${$(r.pl)}**`)].join('\n');
      }

      case 'show_summary': {
        const l = await loadLedger(prisma, userId);
        const venue = str('venue');
        const today = str('date_str') ?? todayYmd();
        const show = venue
          ? l.shows.find((s) => s.name.toLowerCase().includes(venue.toLowerCase()))
          : l.shows.find((s) => s.startDate <= today && today <= s.endDate);
        if (!show && !venue) return 'No show today. Pass `venue:` with the show name, or add the show on the Shows page.';
        const since = str('date_str') ?? show?.startDate ?? today;
        const t = showTally(l, { showId: show?.id, text: venue, since });
        return [
          `**${show?.name ?? venue} — since ${since}**`,
          `Bought: ${t.bought.n} card(s), ${$(t.bought.total)}`,
          `Sold: ${t.sold.n} card(s), ${$(t.sold.proceeds)} (P&L ${$(t.sold.pl)}${t.sold.salesTax ? `, tax collected ${$(t.sold.salesTax)}` : ''})`,
          `**Net cash: ${$(t.net)}**`,
          ...t.byPaymentMethod.map((p) => `- ${p.method}: in ${$(p.in)}, out ${$(p.out)}`),
        ].join('\n');
      }

      case 'show_pl': {
        const l = await loadLedger(prisma, userId);
        const q = str('show') ?? '';
        const found = l.shows.filter((s) => textMatches(q, `${s.name} ${s.startDate}`));
        const exact = found.filter((s) => s.name.toLowerCase() === q.toLowerCase());
        if (found.length === 0) return `No show matches "${q}". Yours: ${l.shows.map((s) => s.name).join(', ') || 'none yet'}.`;
        const show = exact[0] ?? found[0];
        const n = showNumbers(l, show.id, (await startCash(userId)).get(show.id));
        const pc = n.p.pc;
        return [
          `**${show.name}** (${show.startDate}${show.endDate !== show.startDate ? ` to ${show.endDate}` : ''})`,
          `Sales **${$(n.p.sales.proceeds)}** (${n.p.sales.n}) · profit **${$(n.profit)}** · ${n.cash}`,
          `Bought ${n.p.purchases.n} for ${$(n.p.purchases.basis)} · ${n.p.trades.n} trade(s)${n.p.expenses ? ` · expenses ${$(n.p.expenses)}` : ''}`,
          pc.sales.n || pc.trades.n || pc.bought ? `PC cards, not counted above: sold ${pc.sales.n} for ${$(pc.sales.proceeds)}, traded ${pc.trades.n}, bought ${pc.bought} for ${$(pc.boughtBasis)}` : '',
          n.c.unlinkedTrades ? `⚠ ${n.c.unlinkedTrades} trade(s) have no cards paired, so cash may be off.` : '',
          found.length > 1 && !exact.length ? `Also matches: ${found.slice(1).map((s) => s.name).join(', ')}` : '',
          appUrl('/shows'),
        ].filter(Boolean).join('\n');
      }

      case 'pl_by_show': {
        const [l, start] = await Promise.all([loadLedger(prisma, userId), startCash(userId)]);
        const y = num('year');
        const shows = l.shows.filter((s) => !y || s.startDate.startsWith(String(y))).sort((a, b) => b.startDate.localeCompare(a.startDate));
        if (!shows.length) return 'No shows logged.';
        const lines = shows.slice(0, 18).map((s) => {
          const n = showNumbers(l, s.id, start.get(s.id));
          return `- ${s.startDate.slice(5)} **${s.name}**: sales ${$(n.p.sales.proceeds)}, profit **${$(n.profit)}**, ${n.cash}`;
        });
        return [`**By show${y ? `, ${y}` : ''}** (Business cards)`, ...lines, shows.length > 18 ? `...and ${shows.length - 18} more` : '', appUrl('/shows')].filter(Boolean).join('\n');
      }

      case 'breakdown': {
        const y = String(num('year') ?? new Date().getFullYear());
        const by = str('group_by') as GroupBy;
        const rows = breakdown(await loadLedger(prisma, userId), by, { year: y });
        if (!rows.length) return `No sales or trades in ${y}.`;
        return [`**${y} by ${by === 'paymentMethod' ? 'payment method' : by}**`, ...rows.slice(0, 25).map((r) => `- ${r.key}: ${r.n} for ${$(r.proceeds)}, profit **${$(r.pl)}**`), rows.length > 25 ? `...and ${rows.length - 25} more` : ''].filter(Boolean).join('\n');
      }

      case 'tax_collected': {
        const now = quarterOf(todayYmd());
        const y = num('year') ?? now.year;
        const q = num('quarter') ?? now.quarter;
        const rate = num('rate') ?? DEFAULT_SALES_TAX_RATE;
        const t = salesTaxForQuarter(await loadLedger(prisma, userId), y, q, rate);
        return [
          `**Sales tax — Q${q} ${y}** (${t.start} to ${t.end})`,
          `**You owe your state: ${$(t.owed)}** (${t.owedSaleCount} show sale(s))`,
          t.estimatedSaleCount ? `- ${$(t.owedRecorded)} recorded + ${$(t.owedEstimated)} ESTIMATED at ${rate}% on ${$(t.estimatedProceeds)} across ${t.estimatedSaleCount} sale(s) with no tax logged` : '',
          `Platform-remitted (not yours to pay): ${t.platformSaleCount} sale(s), ${$(t.platformTax)} tax.`,
          t.otherSaleCount ? `Other cash sales, not at a known show or PC (excluded): ${t.otherSaleCount}, ${$(t.otherProceeds)}.` : '',
          t.tradeCount ? `${t.tradeCount} trade(s) excluded — sales tax only applies to things sold.` : '',
          appUrl(`/tax?year=${y}&quarter=${q}`),
        ].filter(Boolean).join('\n');
      }

      case 'tax_estimate': {
        const y = String(num('year') ?? new Date().getFullYear());
        const e = incomeTaxEstimate(await loadLedger(prisma, userId), y, num('rate') ?? DEFAULT_INCOME_TAX_RATE);
        return [
          `**Rough tax set-aside for ${y}** (at ${e.rate}%)`,
          `- Realized from sales ${$(e.salesPl)} · from trades ${$(e.tradesPl)}`,
          `- Realized P&L ${$(e.realizedPl)} − expenses ${$(e.expenses)} = ${$(e.taxableIncome)}`,
          `**Set aside roughly ${$(e.setAside)}.**`,
          '_A gut-check, not tax advice._',
        ].join('\n');
      }

      case 'net_spend': {
        const y = num('year');
        const n = netSpend(await loadLedger(prisma, userId), { year: y ? String(y) : undefined });
        return [
          `**Net cash tied up (${y ?? 'all time'})**`,
          `+ Purchases ${$(n.purchases)} + expenses ${$(n.expenses)}`,
          `− Cash sales ${$(n.cashSales)} − trade cash received ${$(n.tradeCashReceived)} + trade cash paid ${$(n.tradeCashPaid)}`,
          `**= ${$(n.net)}**`,
        ].join('\n');
      }

      case 'audit': {
        const checks = runAudit(await loadLedger(prisma, userId)).filter((c) => c.items.length > 0);
        if (checks.length === 0) return '**Data audit: no issues found.**';
        return [`**Data audit** (read-only)`, ...checks.map((c) => `- ${c.title}: **${c.items.length}**`), appUrl('/audit')].join('\n');
      }

      case 'undo': {
        const last = await prisma.activityLog.findFirst({
          where: { userId, source: 'discord', undoneAt: null, action: { not: 'undo' } },
          orderBy: { id: 'desc' },
        });
        if (!last) return 'Nothing from Discord to undo.';
        await ledger.undo(ctx, last.id);
        return `Undid: ${last.summary}`;
      }

      case 'sync': {
        const r = await syncLedgerToSheet(userId);
        const p = r.pulled;
        return [
          `**Google Sheet:** ${r.status === 'ok' ? r.message : `${r.status}: ${r.message}`}`,
          ...(p?.applied ?? []).slice(0, 10).map((x) => `- applied ${x}`),
          ...(p?.added ?? []).slice(0, 10).map((x) => `- added ${x}`),
          ...(p?.rejected ?? []).slice(0, 10).map((x) => `- ⚠ ${x}`),
          ...(p?.conflicts ?? []).slice(0, 10).map((c) => `- ⚠ #${c.id} ${c.header} changed in both places; kept app value "${c.app}"`),
        ].join('\n');
      }

      case 'task': {
        try {
          const t = await createAgentTask({ title: str('what') ?? '', details: str('details'), requestedBy: 'Discord' });
          return [
            `**Task #${t.number} queued** for the background agent: ${t.url}`,
            'It works in the cloud (your PC can be off), runs every check, and opens a pull request with a preview link. Then it asks you here whether to push it to prod.',
            'Progress and the result are posted on the issue and in the agent channel. To change something afterwards, comment `@claude …` on the pull request.',
          ].join('\n');
        } catch (e) {
          if (e instanceof AgentTaskError) return e.message;
          throw e;
        }
      }

      case 'ask': {
        try {
          const q = str('question') ?? '';
          const title = q.length > 120 ? `${q.slice(0, 117)}...` : q;
          const t = await createAgentTask({ title, details: q, requestedBy: 'Discord', kind: 'question' });
          return [
            `**Question #${t.number} received.** An agent is looking into it (read-only: it can't change anything) and will post the answer in the agent channel and on ${t.url}, usually within a few minutes.`,
            'To follow up, comment on that issue.',
          ].join('\n');
        } catch (e) {
          if (e instanceof AgentTaskError) return e.message;
          throw e;
        }
      }

      case 'ship': {
        try {
          return await shipPr(num('pr') ?? 0, null);
        } catch (e) {
          if (e instanceof ShipError) return `**Not pushed.** ${e.message}`;
          throw e;
        }
      }

      case 'report': {
        const { report } = await runDailyReport(userId, { send: false });
        const m = formatReport(report);
        return `**${m.subject}**\n${m.text}`;
      }

      case 'reconcile':
        return `Drop today's Card Ladder exports here: ${appUrl('/reconcile')}`;

      case 'dashboard':
        return `P&L dashboard: ${appUrl('/pnl')}`;

      default:
        return `Unknown command: /${data.name}`;
    }
  } catch (e) {
    if (e instanceof ledger.LedgerError) return e.message;
    if (e && typeof e === 'object' && 'errors' in e) return `Invalid input: ${(e as { errors: { message: string }[] }).errors.map((x) => x.message).join('; ')}`;
    throw e;
  }
}
