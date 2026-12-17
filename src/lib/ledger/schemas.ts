import { z } from 'zod';

/** Request schemas for /api/ledger/*, shared with the UI forms. */

export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const text = z.string().trim().max(500);
const optText = text.nullish().transform((v) => (v === '' ? null : v ?? undefined));
const money = z.coerce.number().finite().min(0).max(10_000_000);
const optMoney = z.union([money, z.null()]).optional();
const collection = z.enum(['PC', 'BUSINESS']);
const remitter = z.enum(['PLATFORM', 'ME']).nullish();

const cardId = z.number().int().positive();
export const removeTradeSchema = z.object({
  target: z.union([z.literal('trade'), z.object({ side: z.enum(['given', 'received']), cardId })]),
  deleteReceived: z.array(cardId).default([]),
  revision: z.string().min(1),
}).strict();
export type RemoveTradeInput = z.infer<typeof removeTradeSchema>;

export const buySchema = z.object({
  cardName: z.string().trim().min(1, 'Card name is required').max(500),
  subject: optText,
  year: optText,
  setName: optText,
  variation: optText,
  number: optText,
  category: optText,
  condition: optText,
  gradedCert: optText,
  population: optText,
  quantity: z.coerce.number().int().positive().max(10_000).optional(),
  price: money,
  currentValue: optMoney,
  date: ymd.optional(),
  source: optText,
  paymentMethod: optText,
  collection: collection.optional(),
  location: optText,
  notes: optText,
  showId: z.coerce.number().int().nullish(),
});

export const buyLotSchema = buySchema.omit({ cardName: true, price: true, quantity: true }).extend({
  total: money,
  allocation: z.enum(['EVEN', 'WEIGHTED']),
  lines: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(500),
        quantity: z.coerce.number().int().positive(),
        weight: z.coerce.number().positive().optional(),
      })
    )
    .min(1)
    .max(200),
});

export const cardPatchSchema = buySchema
  .omit({ price: true, date: true })
  .partial()
  .extend({
    costBasis: money.optional(),
    dateAcquired: ymd.nullish(),
    acquisitionType: z.enum(['PURCHASE', 'TRADE_IN']).optional(),
    photoUrl: optText,
  })
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');

export const sellSchema = z.object({
  price: money,
  date: ymd.optional(),
  buyer: optText,
  venue: optText,
  paymentMethod: optText,
  salesTax: optMoney,
  taxRemittedBy: remitter,
  notes: optText,
  showId: z.coerce.number().int().nullish(),
});

export const tradeSchema = z.object({
  receivedCard: z.string().trim().min(1, 'What did you receive?').max(500),
  receivedValue: money,
  cashPaid: money.optional(),
  cashReceived: money.optional(),
  date: ymd.optional(),
  counterparty: optText,
  venue: optText,
  paymentMethod: optText,
  salesTax: optMoney,
  notes: optText,
  showId: z.coerce.number().int().nullish(),
  receivedCollection: collection.optional(),
});

export const disposalPatchSchema = z
  .object({
    date: ymd.optional(),
    proceeds: money.optional(),
    cashPaid: optMoney,
    cashReceived: optMoney,
    counterparty: optText,
    venue: optText,
    paymentMethod: optText,
    salesTax: optMoney,
    taxRemittedBy: remitter,
    notes: optText,
    showId: z.coerce.number().int().nullish(),
    type: z.enum(['SALE', 'TRADE']).optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');

export const moveSchema = z.object({ ids: z.array(z.number().int()).min(1).max(5000), collection });

export const expenseSchema = z.object({
  description: optText,
  amount: money,
  category: z.string().trim().max(100).optional(),
  date: ymd.optional(),
  paymentMethod: optText,
  showId: z.coerce.number().int().nullish(),
});

export const showSchema = z.object({
  name: z.string().trim().min(1).max(200),
  startDate: ymd,
  endDate: ymd.optional(),
  claimRows: z.boolean().optional(),
  cashIn: optMoney,
  cashOut: optMoney,
  cashNotes: optText,
});

export const linkSalesSchema = z.object({ disposalIds: z.array(z.number().int()).min(1).max(5000) });

/** Trade builder: cards you gave + cash ↔ cards you got. */
const ids = z.array(z.coerce.number().int().positive()).max(200);
export const buildTradeSchema = z.object({
  tradeId: z.coerce.number().int().positive().nullish(),
  date: ymd.optional(),
  counterparty: optText,
  notes: optText,
  given: ids.default([]),
  received: ids.default([]),
  newReceived: z.array(z.object({ cardName: z.string().trim().min(1, 'Name the card you got').max(500), value: money, collection: collection.optional() })).max(50).default([]),
  cashPaid: money.optional(),
  cashReceived: money.optional(),
  venue: optText,
  paymentMethod: optText,
  /** Trade value per card id: "traded out at" for cards you gave, "traded in at" for cards you got. */
  values: z.record(z.string().regex(/^\d+$/), money).optional(),
});
