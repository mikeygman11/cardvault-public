// Kept import-free so scripts/register-discord-commands.ts can load it under
// plain ts-node (no `@/` path-alias resolution, no Prisma).
//
// Names and options mirror the card_pl bot's commands so muscle memory carries
// over. Card numbers (#1234) are the same ones card_pl used.

const STRING = 3;
const INTEGER = 4;
const NUMBER = 10;

const opt = (type: number, name: string, description: string, extra: Record<string, unknown> = {}) => ({
  type, name, description, required: false, ...extra,
});
const req = (type: number, name: string, description: string, extra: Record<string, unknown> = {}) =>
  opt(type, name, description, { ...extra, required: true });

const collectionChoice = { choices: [{ name: 'Business (flip inventory)', value: 'BUSINESS' }, { name: 'PC (personal collection)', value: 'PC' }] };
const date = opt(STRING, 'date_str', 'Date YYYY-MM-DD (default: today)');
const payment = opt(STRING, 'payment_method', 'cash, Zelle, Venmo, PayPal, ...');
const year = opt(INTEGER, 'year', 'Year, e.g. 2026 (default: this year)');

const collect = (names: [string, string][]) => ({ choices: names.map(([name, value]) => ({ name, value })) });

export const COMMAND_DEFINITIONS = [
  {
    name: 'buy_lot',
    description: 'Log several cards bought together for one price; the cost is split across them',
    options: [
      req(NUMBER, 'total_price', 'Total paid for the lot ($)', { min_value: 0 }),
      req(STRING, 'cards', 'Cards separated by ;  Each can be: name | qty | weight', { max_length: 4000 }),
      opt(STRING, 'allocation', 'How to split the cost (default even)', collect([['EVEN (by quantity)', 'EVEN'], ['WEIGHTED (by the weights you give)', 'WEIGHTED']])),
      date,
      opt(STRING, 'source', 'Where you bought it'),
      payment,
      opt(STRING, 'collection', 'Business or PC (default Business)', collectionChoice),
      opt(STRING, 'notes', 'Notes'),
    ],
  },
  {
    name: 'edit_sale',
    description: 'Fix one field on a past sale or trade',
    options: [
      req(INTEGER, 'card_id', 'Card # that was sold or traded'),
      req(STRING, 'field', 'What to change', collect([
        ['price (sale or trade value)', 'proceeds'], ['venue (show or platform)', 'venue'], ['payment method', 'paymentMethod'], ['sales tax collected', 'salesTax'],
        ['cash paid (trades)', 'cashPaid'], ['cash received (trades)', 'cashReceived'], ['buyer / who you traded with', 'counterparty'], ['date (YYYY-MM-DD)', 'date'], ['notes', 'notes'],
      ])),
      req(STRING, 'value', 'New value'),
    ],
  },
  {
    name: 'reclassify',
    description: 'Switch a past sale to a trade, or a trade to a cash sale',
    options: [
      req(INTEGER, 'card_id', 'Card # that was sold or traded'),
      req(STRING, 'as', 'What it really was', collect([['Cash sale', 'SALE'], ['Trade', 'TRADE']])),
      opt(NUMBER, 'cash_paid', 'Cash you added to the trade ($)', { min_value: 0 }),
      opt(NUMBER, 'cash_received', 'Cash you got in the trade ($)', { min_value: 0 }),
    ],
  },
  {
    name: 'reclassify_acquisition',
    description: 'Fix how you GOT a card: bought with cash, or received in a trade',
    options: [req(INTEGER, 'card_id', 'Card #'), req(STRING, 'as', 'How you got it', collect([['Bought with cash', 'PURCHASE'], ['Received in a trade', 'TRADE_IN']]))],
  },
  {
    name: 'show_pl',
    description: 'One show: sales, profit, cash left, cards bought',
    options: [req(STRING, 'show', 'Show name, or part of it')],
  },
  { name: 'pl_by_show', description: 'Sales, profit and cash for every show', options: [year] },
  {
    name: 'breakdown',
    description: 'Sales and profit sliced by month, show, category or payment method',
    options: [
      req(STRING, 'group_by', 'Slice by', collect([['month', 'month'], ['show', 'show'], ['venue', 'venue'], ['category', 'category'], ['payment method', 'paymentMethod'], ['PC vs Business', 'collection']])),
      year,
    ],
  },
  {
    name: 'buy',
    description: 'Log a card purchase',
    options: [
      req(STRING, 'card', 'Card name'),
      req(NUMBER, 'price', 'Total price paid ($)', { min_value: 0 }),
      opt(INTEGER, 'qty', 'Quantity (default 1)', { min_value: 1 }),
      date,
      opt(STRING, 'source', 'Where you bought it (show name, eBay, ...)'),
      payment,
      opt(STRING, 'collection', 'Business or PC (default Business)', collectionChoice),
      opt(NUMBER, 'value', 'Current market value, if known ($)', { min_value: 0 }),
      opt(STRING, 'notes', 'Notes'),
    ],
  },
  {
    name: 'sell',
    description: 'Log a cash sale of a card you hold',
    options: [
      req(INTEGER, 'card_id', 'Card # from /inventory'),
      req(NUMBER, 'price', 'Sale price received ($), NOT including sales tax', { min_value: 0 }),
      date,
      opt(STRING, 'buyer', 'Buyer'),
      opt(STRING, 'venue', 'Show name, eBay, Whatnot, local, ...'),
      payment,
      opt(NUMBER, 'sales_tax', 'Sales tax you collected on top ($)', { min_value: 0 }),
      opt(STRING, 'tax_remitted_by', 'Who remits it (default: guessed from venue)', {
        choices: [{ name: 'Platform (eBay/Whatnot/CollX/Veriswap remit it)', value: 'PLATFORM' }, { name: 'Me (I owe my state)', value: 'ME' }],
      }),
      opt(STRING, 'notes', 'Notes'),
    ],
  },
  {
    name: 'trade',
    description: 'Log a trade: give up a card you hold, receive another (+ optional cash)',
    options: [
      req(INTEGER, 'card_id', "Card # you're giving up"),
      req(STRING, 'received_card', 'What you received'),
      req(NUMBER, 'received_value', 'Your fair-market-value estimate of what you received ($)', { min_value: 0 }),
      opt(NUMBER, 'cash_paid', 'Cash YOU paid on top ($)', { min_value: 0 }),
      opt(NUMBER, 'cash_received', 'Cash YOU received on top ($)', { min_value: 0 }),
      date,
      opt(STRING, 'counterparty', 'Who you traded with'),
      opt(STRING, 'venue', 'Show name, local, ...'),
      payment,
      opt(STRING, 'notes', 'Notes'),
    ],
  },
  {
    name: 'expense',
    description: 'Log a business expense (toploaders, table fees, shipping supplies, ...)',
    options: [
      req(STRING, 'description', 'What it was'),
      req(NUMBER, 'amount', 'Amount ($)', { min_value: 0 }),
      opt(STRING, 'category', 'supplies, table fee, shipping, grading, ... (default supplies)'),
      date,
      payment,
    ],
  },
  {
    name: 'reprice',
    description: "Update a held card's current market value",
    options: [req(INTEGER, 'card_id', 'Card #'), req(NUMBER, 'value', 'Current market value ($)', { min_value: 0 })],
  },
  {
    name: 'edit',
    description: 'Fix a field on a card',
    options: [
      req(INTEGER, 'card_id', 'Card #'),
      req(STRING, 'field', 'Field to change', {
        choices: [
          { name: 'card name', value: 'cardName' },
          { name: 'subject (player)', value: 'subject' },
          { name: 'cost basis (price paid)', value: 'costBasis' },
          { name: 'current value', value: 'currentValue' },
          { name: 'quantity', value: 'quantity' },
          { name: 'date acquired (YYYY-MM-DD)', value: 'dateAcquired' },
          { name: 'condition / grade', value: 'condition' },
          { name: 'source', value: 'source' },
          { name: 'location', value: 'location' },
          { name: 'payment method', value: 'paymentMethod' },
          { name: 'notes', value: 'notes' },
        ],
      }),
      req(STRING, 'value', 'New value'),
    ],
  },
  {
    name: 'move',
    description: 'Move a card between your PC and Business inventory',
    options: [req(INTEGER, 'card_id', 'Card #'), req(STRING, 'to', 'Move to', collectionChoice)],
  },
  {
    name: 'inventory',
    description: 'Search your current holdings',
    options: [opt(STRING, 'search', 'Card name, player, or cert #'), opt(STRING, 'collection', 'Only PC or only Business', collectionChoice)],
  },
  { name: 'find', description: 'Search your ENTIRE history (holding, sold, traded)', options: [req(STRING, 'search', 'Card name or player')] },
  { name: 'card', description: 'Full detail on one card', options: [req(INTEGER, 'card_id', 'Card #')] },
  {
    name: 'pl',
    description: 'P&L summary for a year',
    options: [year, opt(STRING, 'collection', 'Only PC or only Business', collectionChoice)],
  },
  {
    name: 'pl_by_month',
    description: 'P&L by month, or pass month for one month in detail',
    options: [year, opt(INTEGER, 'month', 'Month 1-12 for one month in detail', { min_value: 1, max_value: 12 })],
  },
  {
    name: 'show_summary',
    description: "Live running tally for a show: bought, sold, net, by payment method",
    options: [opt(STRING, 'venue', 'Show name (default: today’s show)'), date],
  },
  {
    name: 'tax_collected',
    description: 'Sales tax you owe for a quarter (show sales only)',
    options: [year, opt(INTEGER, 'quarter', 'Quarter 1-4 (default: this quarter)', { min_value: 1, max_value: 4 }), opt(NUMBER, 'rate', 'Sales tax rate % (default 6.625, NJ)')],
  },
  {
    name: 'tax_estimate',
    description: 'Rough income-tax set-aside from realized P&L (not tax advice)',
    options: [year, opt(NUMBER, 'rate', 'Combined rate % (default 25)')],
  },
  { name: 'net_spend', description: 'Net cash you actually have tied up', options: [opt(INTEGER, 'year', 'Year (default: all time)')] },
  { name: 'audit', description: 'Read-only data integrity check' },
  { name: 'sync', description: 'Pull your edits from the Google Sheet, then refresh it' },
  {
    name: 'task',
    description: 'Hand a coding task to the background agent (it opens a pull request for you)',
    options: [
      req(STRING, 'what', 'What to build or fix, in a sentence', { max_length: 200 }),
      opt(STRING, 'details', 'More detail: where, how it should behave, examples', { max_length: 3000 }),
    ],
  },
  {
    name: 'ship',
    description: 'Push a finished task to prod (only if its checks passed)',
    options: [req(INTEGER, 'pr', 'Pull request number', { min_value: 1 })],
  },
  { name: 'report', description: 'What to buy and sell today, with a fresh eBay scan' },
  {
    name: 'ask',
    description: 'Ask anything about your cards, P&L, trades or the app; an agent looks it up and answers here',
    options: [req(STRING, 'question', 'Your question', { max_length: 1500 })],
  },
  { name: 'undo', description: 'Undo your most recent action from Discord' },
  { name: 'reconcile', description: 'Link to compare today’s Card Ladder exports' },
  { name: 'dashboard', description: 'Link to the P&L dashboard with charts' },
];
