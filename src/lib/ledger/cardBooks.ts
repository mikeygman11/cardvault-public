import type { WorkBook } from 'xlsx';
import { round2 } from './types';
import type { Ledger, LedgerShow, Ymd } from './types';
import { showCashFlow } from './shows';

/**
 * The card lines out of the owner's master budget: every "Sports Cards" row,
 * plus rows filed under Hobbies, Subscriptions or Personal that are really
 * for the card business (show tables, supplies, grading, insurance).
 *
 * The budget is the source for money. Card Ladder doesn't have low-end
 * singles or everything the owner buys, so the two are never forced to match.
 * Rows that have nothing to do with cards are never kept: the workbook also
 * holds the owner's pay and personal spending.
 */

export const GROUPS = {
  cards: 'Cards and lots',
  tables: 'Show tables',
  supplies: 'Supplies and displays',
  grading: 'Grading',
  shipping: 'Shipping',
  insurance: 'Insurance',
  memberships: 'Memberships (Card Ladder, PSA)',
  travel: 'Travel',
  fees: 'Fees',
  float: 'Cash taken to shows',
  check: 'Not sure: you decide',
  sales: 'Sales',
  refunds: 'Refunds',
  skip: 'Not for cards',
} as const;
export type Group = keyof typeof GROUPS;
/** Real costs. Cash taken to a show isn't one: it's the same money coming back or turning into cards. */
export const COSTS: Group[] = ['cards', 'tables', 'supplies', 'grading', 'shipping', 'insurance', 'memberships', 'travel', 'fees'];

export interface BookLine {
  /** Same when a newer copy of the budget is uploaded, so corrections stick. */
  key: string;
  row: number;
  month: string; // YYYY-MM
  what: string;
  notes: string;
  account: string;
  filedUnder: string;
  amount: number;
  way: 'out' | 'in';
  group: Group;
  /** Only lines from the app know their day; the budget just says the month. */
  date?: Ymd;
  /** 'app': a card or expense logged in the app. 'added': a money line typed into the app. Neither is in the budget yet. */
  from?: 'app' | 'added';
  card?: Named;
}
export interface BooksData { year: string; lines: BookLine[]; lastMonth: string }

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const text = (v: unknown) => (v == null ? '' : String(v).trim());

// ── which show a line is about ──

const SHOWS: { name: string; line: RegExp; app?: RegExp }[] = [
  { name: 'Elks', line: /\belks\b|old bridge/i, app: /elks|old bridge/i },
  { name: 'Exit 117', line: /\bexit\b/i },
  { name: 'iPlay', line: /\biplay\b/i },
  { name: 'Hofstra', line: /hofstra/i },
  { name: 'Bordentown', line: /bordentown/i },
  { name: 'Moorestown', line: /moorestown/i },
  { name: 'Manahawkin', line: /manahawkin/i },
  { name: 'Inside the Dome', line: /inside the dome/i },
  { name: 'Central Jersey Classic', line: /central jersey classic|\bcj classic/i },
  { name: 'East Coast National', line: /east coast/i },
  { name: 'Shore Sports', line: /shore sports/i, app: /shore sports|hard rock/i },
  { name: 'AC Show', line: /\bac\b.*(show|table)|\bac table/i, app: /\bac\b|hard rock/i },
  { name: 'Colts Neck', line: /colts neck/i },
  { name: 'Bowman Show', line: /bowman show/i },
  { name: 'Dallas Card Show', line: /dallas card show/i },
  { name: 'Cherry Hill', line: /cherry hill/i },
];

const UNNAMED = 'Unnamed card show';
export function showsIn(what: string, notes: string): string[] {
  const t = `${what} ${notes}`;
  const hit = SHOWS.filter((s) => s.line.test(t)).map((s) => s.name);
  return hit.length ? hit : /\bcard show\b/i.test(t) ? [UNNAMED] : [];
}

// ── what kind of line it is ──

const NOT_CARDS = /rockies|\bumps?\b|umpire|kalshi|fanduel|jerseys?\b(?! classic)|\bgolf\b|fantasy|d-?bat\b|\bbat\b|\blegos?\b|radar gun|bruce bolt|team fee|season money|sketch book|flyers|poker|\bpsn\b|parking|cages?\b|driving range|seatgeek|raffle|\bpayment\b/i;
const SUPPLIES = /topload|sleeve|\bmags?\b|magnetic|pro ?mold|\bcase\b|display|riser|showcase|holder|suppl|\bboxes\b|breaker mat|tablecloth|microfiber|graded ?guard|ding defend|banner|protector|light box|team bags|dividers|bubble mailer|markers/i;

/** null: nothing to do with cards, so it isn't kept. */
export function groupOf(filedUnder: string, what: string, notes: string, way: 'out' | 'in'): Group | null {
  const t = `${what} ${notes}`;
  const show = showsIn(what, notes).length > 0;
  if (filedUnder === 'Sports Cards') {
    if (way === 'in') return /refund|reimburse|cancel/i.test(t) ? 'refunds' : 'sales';
    if (/cash brought|\bcash in\b|^brought$/i.test(`${what}`) || /\bbrought\b/i.test(notes)) return 'float';
    if (/pirate ship|postage|\busps\b/i.test(t)) return 'shipping';
    if (/grading/i.test(t)) return 'grading';
    if (/\btable\b/i.test(t)) return 'tables';
    return 'cards';
  }
  if (filedUnder === 'Subscriptions') return /card ladder|\bpsa\b/i.test(t) ? 'memberships' : null;
  const named = show && !/^card show$/i.test(what);
  if (filedUnder === 'Personal') return /mag stickers|topload|card sleeve/i.test(t) ? 'supplies' : null;
  if (filedUnder !== 'Hobbies') return null;
  if (!named && NOT_CARDS.test(t)) return null;
  if (/insurance/i.test(t)) return 'insurance';
  if (/grading/i.test(t)) return 'grading';
  if (/showcase/i.test(t)) return 'supplies';
  if (named || /\btables?\b/i.test(t)) return 'tables';
  if (SUPPLIES.test(t)) return 'supplies';
  return 'check';
}

// ── reading the workbook ──

type Row = Record<string, unknown>;

export function parseBooks(wb: WorkBook, rowsOf: (sheet: string) => Row[]): BooksData {
  const name = wb.SheetNames.find((n) => /^transactions$/i.test(n.trim()));
  const rows = name ? rowsOf(name) : [];
  const head = rows[0] ?? {};
  if (!name || !['Description', 'Category', 'Amount', 'Type', 'Month'].every((h) => h in head)) {
    throw new Error('No "Transactions" sheet with Description, Category, Amount, Type and Month columns.');
  }
  const setup = wb.SheetNames.find((n) => /^setup$/i.test(n.trim()));
  const yearRow = setup ? rowsOf(setup).find((r) => Object.values(r).some((v) => /^year$/i.test(text(v)))) : undefined;
  const year = Object.values(yearRow ?? {}).map(text).find((v) => /^20\d\d$/.test(v)) ?? /20\d\d/.exec(rows.map((r) => (r.Date instanceof Date ? String(r.Date.getUTCFullYear()) : '')).join(' '))?.[0];
  if (!year) throw new Error('Couldn\'t tell which year this budget is for.');

  const seen = new Map<string, number>();
  const lines: BookLine[] = [];
  rows.forEach((r, i) => {
    const amount = typeof r.Amount === 'number' ? r.Amount : NaN;
    const m = MONTHS.indexOf(text(r.Month).toLowerCase());
    if (!amount || Number.isNaN(amount) || m < 0) return;
    const signed = typeof r['Signed Amount'] === 'number' ? (r['Signed Amount'] as number) : 0;
    const type = text(r.Type).toLowerCase();
    const way = type === 'income' ? 'in' : type === 'expense' ? 'out' : signed > 0 ? 'in' : signed < 0 ? 'out' : null;
    if (!way || type === 'temp') return;
    const [what, notes, filedUnder] = [text(r.Description), r.Notes instanceof Date ? '' : text(r.Notes), text(r.Category)];
    const group = groupOf(filedUnder, what, notes, way);
    if (!group) return;
    const month = `${year}-${String(m + 1).padStart(2, '0')}`;
    const base = `${month}|${what}|${notes}|${amount}|${way}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    lines.push({ key: n > 1 ? `${base}|${n}` : base, row: i + 2, month, what, notes, account: text(r.Account), filedUnder, amount: round2(Math.abs(amount)), way, group });
  });
  if (!lines.length) throw new Error('No card lines found in this budget.');
  return { year, lines, lastMonth: lines.reduce((a, l) => (l.month > a ? l.month : a), '') };
}

/** A correction: another group, or 'flip' for money that came in but was written down as going out. */
export type Edit = Group | 'flip';
export const withEdits = (lines: BookLine[], edits: Record<string, string>): BookLine[] =>
  lines.map((l) => {
    const e = edits[l.key];
    if (e === 'flip') return { ...l, way: 'in', group: 'sales' };
    return e && e in GROUPS ? { ...l, group: e as Group } : l;
  });

/** Review ambiguous entries. payment totals from a show are money in. */
export const looksBackwards = (l: BookLine): boolean =>
  l.way === 'out' && l.group === 'cards' && /aggregated/i.test(`${l.what} ${l.notes}`) && showsIn(l.what, l.notes).length > 0;

// ── the rest of the year, from the app ──

const EXPENSE_GROUPS: [RegExp, Group][] = [[/table|show fee|booth/i, 'tables'], [/grad/i, 'grading'], [/ship|postage/i, 'shipping'], [/insur/i, 'insurance'], [/member|subscri|card ladder|psa/i, 'memberships'], [/travel|gas|hotel|toll/i, 'travel'], [/\bfees?\b/i, 'fees']];
export const expenseGroup = (category: string, description: string | null): Group => EXPENSE_GROUPS.find(([rx]) => rx.test(category))?.[1] ?? EXPENSE_GROUPS.find(([rx]) => rx.test(description ?? ''))?.[1] ?? 'supplies';

/**
 * Cash the app saw move: cards bought, cards sold, the cash side of trades,
 * expenses. Cards that came in a trade cost no cash, so they aren't here.
 */
export function appLines(ledger: Ledger, within: (date: Ymd) => boolean): BookLine[] {
  const shows = new Map(ledger.shows.map((s) => [s.id, s.name]));
  const cards = new Map(ledger.cards.map((c) => [c.id, c]));
  const out: BookLine[] = [];
  const add = (key: string, date: Ymd, what: string, notes: string | null | undefined, account: string | null, amount: number, way: 'in' | 'out', group: Group, card?: Ledger['cards'][number]) => {
    if (amount > 0) out.push({ key, row: 0, month: date.slice(0, 7), date, what, notes: notes ?? '', account: account ?? '', filedUnder: ['cards', 'sales'].includes(group) ? 'Sports Cards' : 'Hobbies', amount: round2(amount), way, group, from: 'app', ...(card && { card: { cardId: card.id, cardName: card.cardName, collection: card.collection } }) });
  };
  for (const c of ledger.cards) {
    if (!c.dateAcquired || !within(c.dateAcquired) || c.acquisitionType !== 'PURCHASE' || c.receivedInTradeId) continue;
    add(`card|${c.id}`, c.dateAcquired, c.cardName, (c.showId && shows.get(c.showId)) || c.source, c.paymentMethod, c.costBasis, 'out', 'cards', c);
  }
  for (const d of ledger.disposals) {
    if (!within(d.date)) continue;
    const c = cards.get(d.cardId);
    const where = (d.showId && shows.get(d.showId)) || d.venue;
    const name = c?.cardName ?? `Card #${d.cardId}`;
    if (d.type === 'SALE') add(`sale|${d.id}`, d.date, name, where, d.paymentMethod, d.proceeds, 'in', 'sales', c);
    else {
      add(`sale|${d.id}`, d.date, name, `Cash part of a trade${where ? `, ${where}` : ''}`, d.paymentMethod, d.cashReceived ?? 0, 'in', 'sales', c);
      add(`paid|${d.id}`, d.date, name, `Cash I added to a trade${where ? `, ${where}` : ''}`, d.paymentMethod, d.cashPaid ?? 0, 'out', 'cards', c);
    }
  }
  for (const e of ledger.expenses) if (within(e.date)) add(`expense|${e.id}`, e.date, e.description || e.category, e.showId ? shows.get(e.showId) : '', e.paymentMethod, e.amount, 'out', expenseGroup(e.category, e.description));
  return out;
}

/** Cash you took to a show and cash you counted after. */
export interface Pocket { showId: number; start: number | null; counted: number | null }
/** Counted cash the logged cards don't explain: low-end singles sold, or something bought and not logged. */
export function unloggedCash(ledger: Ledger, show: LedgerShow, pocket: Pocket | undefined): number {
  if (!pocket || pocket.start === null || pocket.counted === null) return 0;
  const c = showCashFlow(ledger, show.id);
  return round2(pocket.counted - pocket.start - c.in + c.out);
}
export function pocketLines(ledger: Ledger, pockets: Pocket[], within: (date: Ymd) => boolean): BookLine[] {
  return ledger.shows.filter((s) => within(s.startDate)).flatMap((s): BookLine[] => {
    const off = unloggedCash(ledger, s, pockets.find((p) => p.showId === s.id));
    if (Math.abs(off) < 1) return [];
    return [{ key: `count|${s.id}`, row: 0, month: s.startDate.slice(0, 7), date: s.startDate, what: off > 0 ? 'Cash sales with no card logged' : 'Cash spent with no card logged', notes: s.name, account: 'Cash', filedUnder: 'Sports Cards', amount: Math.abs(off), way: off > 0 ? 'in' : 'out', group: off > 0 ? 'sales' : 'cards', from: 'app' }];
  });
}

/** Shows logged in the app for months the budget doesn't cover. One typed in by hand wins. */
export function appShows(ledger: Ledger, pockets: Pocket[], have: ShowBook[], within: (date: Ymd) => boolean): ShowBook[] {
  return ledger.shows.filter((s) => within(s.startDate) && !have.some((b) => showCards(b, { ...ledger, shows: [s] }))).map((s) => {
    const c = showCashFlow(ledger, s.id);
    const table = round2(ledger.expenses.filter((e) => e.showId === s.id).reduce((t, e) => t + e.amount, 0));
    const pocket = pockets.find((p) => p.showId === s.id);
    const off = unloggedCash(ledger, s, pocket);
    const cashBack = round2(c.in + Math.max(0, off));
    const bought = round2(c.out + c.digitalOut - table + Math.max(0, -off));
    return { id: `show|${s.id}`, name: s.name, month: s.startDate.slice(0, 7), brought: 0, cashBack, appBack: c.digitalIn, bought, table, made: round2(cashBack + c.digitalIn - bought - table), lines: [], combined: false };
  });
}

/**
 * One year, each dollar once: the budget through its last month, the app
 * after that, plus money typed into the app that the budget doesn't have.
 */
export function yearLines(year: string, budget: BooksData | null, added: BookLine[], ledger: Ledger, pockets: Pocket[] = []): BookLine[] {
  const through = budget?.lastMonth ?? '';
  const id = (l: BookLine) => `${l.month}|${l.way}|${l.amount}`;
  const inBudget = new Map<string, number>();
  for (const l of budget?.lines ?? []) inBudget.set(id(l), (inBudget.get(id(l)) ?? 0) + 1);
  const extra = added.filter((l) => {
    if (!l.month.startsWith(year)) return false;
    const n = inBudget.get(id(l)) ?? 0;
    if (n) inBudget.set(id(l), n - 1);
    return !n; // pasted into the budget and uploaded back: it's there now
  });
  const later = (d: Ymd) => d.startsWith(year) && d.slice(0, 7) > through;
  return [...(budget?.lines ?? []), ...appLines(ledger, later), ...pocketLines(ledger, pockets, later), ...extra];
}

/** Money out less money in, for lines that are real costs or sales. */
export function spentAndSold(lines: BookLine[]): { spent: number; sold: number } {
  const sum = (groups: Group[], plus: 'in' | 'out') => lines.reduce((s, l) => s + (groups.includes(l.group) ? (l.way === plus ? l.amount : -l.amount) : 0), 0);
  return { spent: round2(sum([...COSTS, 'refunds'], 'out')), sold: round2(sum(['sales'], 'in')) };
}

// ── totals ──

export interface GroupTotal { group: Group; label: string; n: number; out: number; in: number; net: number }
export function totals(lines: BookLine[]): GroupTotal[] {
  return (Object.keys(GROUPS) as Group[]).map((group) => {
    const own = lines.filter((l) => l.group === group);
    const sum = (way: 'in' | 'out') => round2(own.filter((l) => l.way === way).reduce((s, l) => s + l.amount, 0));
    const [out, back] = [sum('out'), sum('in')];
    return { group, label: GROUPS[group], n: own.length, out, in: back, net: round2(out - back) };
  }).filter((g) => g.n > 0);
}

// ── by show ──

export interface ShowBook {
  id: string;
  name: string;
  month: string;
  /** Cash taken to the show. */
  brought: number;
  cashBack: number;
  /** Venmo, Zelle, PayPal and so on. */
  appBack: number;
  /** Cards bought there and paid for separately, not out of the cash brought. */
  bought: number;
  table: number;
  /** What the show added to your money, after the table and everything bought there. */
  made: number;
  lines: BookLine[];
  /** More than one show's money was written down together. */
  combined: boolean;
}
export interface ShowBooks { shows: ShowBook[]; looseTables: BookLine[] }

const spelledMonth = (t: string): number => {
  if (/through/i.test(t)) return -1;
  return MONTHS.findIndex((m) => new RegExp(`\\b${m === 'september' ? 'sept(?:ember)?' : m}\\b`, 'i').test(t));
};

/** One entry per show per month, from lines that name the show. */
export function showBooks(lines: BookLine[]): ShowBooks {
  const monthOf = (l: BookLine) => {
    const m = spelledMonth(`${l.what} ${l.notes}`);
    return m < 0 ? l.month : `${l.month.slice(0, 4)}-${String(m + 1).padStart(2, '0')}`;
  };
  // Cards logged in the app are scored on their own show already.
  const money = lines.filter((l) => l.from !== 'app' && l.filedUnder === 'Sports Cards' && l.group !== 'skip' && l.group !== 'tables' && showsIn(l.what, l.notes).length);
  // "Elks and Bordentown Cash" can't be split, so those two share one entry that month.
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k) ?? k; return p === k ? k : find(p); };
  for (const l of money) {
    const ids = showsIn(l.what, l.notes).map((n) => `${monthOf(l)}|${n}`);
    for (const id of ids) if (!parent.has(id)) parent.set(id, id);
    for (const id of ids.slice(1)) parent.set(find(id), find(ids[0]));
  }
  const groups = new Map<string, { names: Set<string>; lines: BookLine[]; month: string }>();
  for (const l of money) {
    const root = find(`${monthOf(l)}|${showsIn(l.what, l.notes)[0]}`);
    const g = groups.get(root) ?? { names: new Set<string>(), lines: [], month: monthOf(l) };
    showsIn(l.what, l.notes).forEach((n) => g.names.add(n));
    g.lines.push(l);
    groups.set(root, g);
  }
  const looseTables: BookLine[] = [];
  // A lone expense isn't a show result.
  for (const [k, g] of Array.from(groups)) if (!g.lines.some((l) => l.way === 'in')) groups.delete(k);
  for (const l of lines.filter((x) => x.group === 'tables' && x.from !== 'app')) {
    const names = showsIn(l.what, l.notes);
    const m = monthOf(l);
    const own = Array.from(groups.values()).filter((g) => names.some((n) => n !== UNNAMED && g.names.has(n)) || (names[0] === UNNAMED && g.names.has(UNNAMED) && g.month === m));
    // Tables are paid ahead: the same month, else the next one.
    const g = own.find((x) => x.month === m) ?? (spelledMonth(`${l.what} ${l.notes}`) < 0 ? own.filter((x) => x.month > m).sort((a, b) => a.month.localeCompare(b.month))[0] : undefined);
    if (g) g.lines.push(l);
    else if (l.way === 'out') looseTables.push(l);
  }
  const shows = Array.from(groups, ([id, g]): ShowBook => {
    const sum = (f: (l: BookLine) => boolean) => round2(g.lines.filter(f).reduce((s, l) => s + l.amount, 0));
    const isCash = (l: BookLine) => /\bcash\b/i.test(`${l.what} ${l.notes} ${l.account}`) && !/apple cash|cash app/i.test(`${l.what} ${l.notes} ${l.account}`);
    const brought = sum((l) => l.group === 'float');
    const cashBack = sum((l) => l.way === 'in' && l.group !== 'tables' && isCash(l));
    const appBack = sum((l) => l.way === 'in' && l.group !== 'tables' && !isCash(l));
    const bought = sum((l) => l.way === 'out' && l.group !== 'tables' && l.group !== 'float');
    const table = round2(sum((l) => l.group === 'tables' && l.way === 'out') - sum((l) => l.group === 'tables' && l.way === 'in'));
    return { id, name: Array.from(g.names).join(' + '), month: g.month, brought, cashBack, appBack, bought, table, made: round2(cashBack + appBack - brought - bought - table), lines: g.lines, combined: g.names.size > 1 };
  });
  return { shows: shows.sort((a, b) => b.month.localeCompare(a.month) || Math.max(...b.lines.map((l) => l.row)) - Math.max(...a.lines.map((l) => l.row))), looseTables };
}

export interface ShowCards { sold: number; proceeds: number; profit: number; traded: number; names: string[] }
/** What the app knows about the same show: cards with a name, which is never all of them. */
export function showCards(b: ShowBook, ledger: Ledger): ShowCards | null {
  const rx = b.name.split(' + ').map((n) => SHOWS.find((s) => s.name === n)).filter((s) => !!s).map((s) => s!.app ?? s!.line);
  const shows = ledger.shows.filter((s) => s.startDate.slice(0, 7) === b.month && rx.some((r) => r.test(s.name)));
  if (!shows.length) return null;
  const ids = new Set(shows.map((s) => s.id));
  const own = ledger.disposals.filter((d) => d.showId !== null && ids.has(d.showId));
  const sales = own.filter((d) => d.type === 'SALE');
  return {
    sold: sales.length, proceeds: round2(sales.reduce((s, d) => s + d.proceeds, 0)), profit: round2(own.reduce((s, d) => s + d.realizedPl, 0)),
    traded: own.length - sales.length, names: shows.map((s) => s.name),
  };
}

// ── putting a card's name on "eBay $12.34" ──

export interface Named { cardId: number; cardName: string; collection: string }
/** A price with cents, bought within a month of the line, is that card. Each card is used once; round prices are left alone. */
export function nameLines(lines: BookLine[], ledger: Ledger): Map<string, Named> {
  const at = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const byCost = new Map<number, Ledger['cards']>();
  for (const c of ledger.cards) if (c.dateAcquired && c.acquisitionType === 'PURCHASE') byCost.set(round2(c.costBasis), [...(byCost.get(round2(c.costBasis)) ?? []), c]);
  const used = new Set<number>();
  const out = new Map<string, Named>();
  for (const l of lines) {
    if (l.from || l.group !== 'cards' || l.way !== 'out' || l.amount % 1 === 0) continue;
    const c = (byCost.get(l.amount) ?? []).filter((x) => !used.has(x.id) && Math.abs(at(x.dateAcquired!) - at(l.month)) <= 1)
      .sort((a, b) => Math.abs(at(a.dateAcquired!) - at(l.month)) - Math.abs(at(b.dateAcquired!) - at(l.month)) || a.id - b.id)[0];
    if (!c) continue;
    used.add(c.id);
    out.set(l.key, { cardId: c.id, cardName: c.cardName, collection: c.collection });
  }
  return out;
}

// ── back into the budget ──

/** The Transactions columns, in the budget's own order, ready to paste under the last row. */
export const BUDGET_COLUMNS = ['Date', 'Description', 'Notes', 'Category', 'Account', 'Amount', 'Type', 'Signed Amount', 'Month'] as const;
export function budgetRow(l: BookLine): (string | number)[] {
  const month = MONTHS[Number(l.month.slice(5, 7)) - 1];
  const category = l.filedUnder || (['cards', 'float', 'sales', 'refunds'].includes(l.group) ? 'Sports Cards' : 'Hobbies');
  const [y, m, d] = (l.date ?? '').split('-');
  return [d ? `${Number(m)}/${Number(d)}/${y}` : '', l.what, l.notes, category, l.account, l.amount, l.way === 'in' ? 'Income' : 'Expense', l.way === 'in' ? l.amount : -l.amount, month[0].toUpperCase() + month.slice(1)];
}
