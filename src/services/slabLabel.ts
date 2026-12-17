import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { envValue } from '@/lib/serviceAuth';
import { GRADERS, type RawCardInfo, type SlabInfo } from '@/lib/ledger/slab';

/**
 * Read a graded slab's label from a photo with Claude's vision model: works
 * for PSA, BGS, SGC and CGC, including graders with no public lookup.
 * Needs ANTHROPIC_API_KEY. The photo goes to Anthropic's API only for this.
 */

export class LabelError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const PROMPT = `This is a photo of a graded sports card slab. Read ONLY the printed label (and the barcode number under it if visible).
Reply with a single JSON object and nothing else:
{"company":"PSA|BGS|SGC|CGC","cert":"cert/serial number digits exactly as printed, keep leading zeros","year":"","set":"manufacturer and set, e.g. Topps Chrome","subject":"player name","cardNumber":"card number without #","variety":"parallel/insert/attributes such as Refractor, Silver Prizm, RC, Auto","grade":"numeric grade e.g. 10 or 9.5","gradeLabel":"grade words e.g. GEM MT","autoGrade":"autograph grade if printed, else null"}
Use null for anything you can't read. Never guess a cert number: if the digits aren't clearly legible, use null.`;

const str = z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim()));
const replySchema = z.object({
  company: z.string().nullish(),
  cert: str,
  year: str,
  set: str,
  subject: str,
  cardNumber: str,
  variety: str,
  grade: str,
  gradeLabel: str,
  autoGrade: str,
});

/** Turn the model's reply into SlabInfo (exported for tests). */
export function parseLabelReply(text: string): SlabInfo {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new LabelError("Couldn't read the label. Try again closer, with less glare.", 422);
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new LabelError("Couldn't read the label. Try again closer, with less glare.", 422);
  }
  const r = replySchema.parse(raw);
  const company = (r.company ?? '').toUpperCase().replace('BECKETT', 'BGS');
  if (!GRADERS.includes(company as (typeof GRADERS)[number])) throw new LabelError("That doesn't look like a PSA, BGS, SGC or CGC label.", 422);
  return {
    company: company as SlabInfo['company'],
    cert: (r.cert ?? '').replace(/[^\d]/g, ''),
    year: r.year, set: r.set, subject: r.subject, cardNumber: r.cardNumber?.replace(/^#/, '') ?? null,
    variety: r.variety, grade: r.grade, gradeLabel: r.gradeLabel, autoGrade: r.autoGrade,
  };
}

const RAW_PROMPT = `This is a photo of one ungraded trading card. Identify it from what is printed on it.
Reply with a single JSON object and nothing else:
{"year":"year of the set","set":"manufacturer and set, e.g. Topps Chrome","subject":"player name","cardNumber":"card number without #","variety":"parallel/insert/attributes such as Refractor, Silver Prizm, RC","serial":"stamped print run such as 12/99","autographed":true or false}
Use null for anything you can't tell from the photo. The card number is usually on the back: never guess it. Only name a parallel you can actually see.`;

const rawSchema = z.object({ year: str, set: str, subject: str, cardNumber: str, variety: str, serial: str, autographed: z.boolean().nullish() });

/** Turn the model's reply about an ungraded card into RawCardInfo (exported for tests). */
export function parseRawReply(text: string): RawCardInfo {
  const fail = () => new LabelError("Couldn't tell what card that is. Try again closer, with less glare, or type it in.", 422);
  let raw: unknown;
  try {
    raw = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '');
  } catch {
    throw fail();
  }
  const r = rawSchema.safeParse(raw);
  if (!r.success || !r.data.subject) throw fail();
  return { ...r.data, cardNumber: r.data.cardNumber?.replace(/^#/, '') ?? null, autographed: r.data.autographed === true };
}

type MediaType = 'image/jpeg' | 'image/png' | 'image/webp';

async function askVision(prompt: string, imageBase64: string, mediaType: MediaType): Promise<string> {
  const apiKey = envValue('ANTHROPIC_API_KEY');
  if (!apiKey) throw new LabelError('Reading cards from photos needs ANTHROPIC_API_KEY (Settings → Setup checklist). Scanning a barcode works without it.', 503);
  const client = new Anthropic({ apiKey });
  try {
    const msg = await client.messages.create({
      model: envValue('SLAB_LABEL_MODEL') ?? 'claude-sonnet-5',
      max_tokens: 500,
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } }, { type: 'text', text: prompt }] }],
    });
    return msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new LabelError('Anthropic rejected ANTHROPIC_API_KEY.', 503);
    if (e instanceof Anthropic.RateLimitError) throw new LabelError('Too many photo reads right now; try again in a minute.', 429);
    throw new LabelError(`Reading the photo failed: ${e instanceof Error ? e.message : 'unknown error'}`, 502);
  }
}

export const readSlabLabel = async (image: string, type: MediaType): Promise<SlabInfo> => parseLabelReply(await askVision(PROMPT, image, type));
export const readRawCard = async (image: string, type: MediaType): Promise<RawCardInfo> => parseRawReply(await askVision(RAW_PROMPT, image, type));
