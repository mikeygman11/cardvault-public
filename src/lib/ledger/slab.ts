/**
 * Graded-slab helpers for the scanner: what a slab's barcode/QR says, and
 * how a cert becomes an inventory card. Pure: shared by the Scan page and
 * the API.
 */

export const GRADERS = ['PSA', 'BGS', 'SGC', 'CGC'] as const;
export type Grader = (typeof GRADERS)[number];

export interface ScanResult {
  company: Grader;
  cert: string;
  /** True when the company was guessed from the number alone (plain barcode). */
  guessed: boolean;
}

/**
 * Read what a slab barcode or QR code contains. QR codes are URLs that name
 * the grader; plain barcodes are just the cert number, so the grader is
 * guessed: Beckett certs are 10 digits with leading zeros (0012345678),
 * everything else defaults to PSA. The Scan page lets you switch.
 */
export function parseScan(raw: string): ScanResult | null {
  const text = raw.trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  const fromUrl = (company: Grader, re: RegExp): ScanResult | null => {
    const m = text.match(re);
    return m ? { company, cert: m[1].replace(/\D/g, ''), guessed: false } : null;
  };
  if (lower.includes('psacard.com')) return fromUrl('PSA', /cert\/(?:[a-z]+\/)?(\d{5,12})/i) ?? fromUrl('PSA', /(\d{6,12})/);
  if (lower.includes('beckett')) return fromUrl('BGS', /item_id=(\d{5,12})/i) ?? fromUrl('BGS', /(\d{6,12})/);
  if (lower.includes('gosgc') || lower.includes('sgccard') || lower.includes('sgcgrading')) return fromUrl('SGC', /(\d{6,12})/);
  if (lower.includes('cgccards') || lower.includes('cgc')) {
    const m = text.match(/(\d{6,10})(?:-(\d{3}))?/);
    return m ? { company: 'CGC', cert: m[2] ? `${m[1]}${m[2]}` : m[1], guessed: false } : null;
  }

  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{5,12}$/.test(digits)) return null;
  const company: Grader = digits.length === 10 && digits.startsWith('00') ? 'BGS' : 'PSA';
  return { company, cert: digits, guessed: true };
}

/** Compare certs regardless of leading zeros or formatting ("0011996418" = "11996418"). */
export function sameCert(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').replace(/^0+/, '');
  return !!n(a) && n(a) === n(b);
}

/** Where to verify a cert on the grader's own site. */
export function verifyUrl(company: Grader, cert: string): string {
  const c = encodeURIComponent(cert);
  switch (company) {
    case 'PSA': return `https://www.psacard.com/cert/${c}`;
    case 'BGS': return `https://www.beckett.com/grading/card-lookup?item_type=BGS&item_id=${c}`;
    case 'SGC': return `https://gosgc.com/certlookup/${c}`;
    case 'CGC': return `https://www.cgccards.com/certlookup/${c}/`;
  }
}

/** What a cert says about the card (from PSA's API or read off the label). */
export interface SlabInfo {
  company: Grader;
  cert: string;
  year?: string | null;
  /** Manufacturer + set, e.g. "Topps Chrome" / "Panini Prizm". */
  set?: string | null;
  subject?: string | null;
  cardNumber?: string | null;
  /** Parallel / insert / attributes, e.g. "Refractor", "Silver Prizm", "RC". */
  variety?: string | null;
  /** Numeric grade as printed, e.g. "10", "9.5". */
  grade?: string | null;
  /** Grade words, e.g. "GEM MT", "PRISTINE". */
  gradeLabel?: string | null;
  /** Autograph grade when the slab has one (e.g. BGS auto 10). */
  autoGrade?: string | null;
  population?: number | null;
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** "PSA 10", "BGS 9.5", "SGC 10 · Auto 10". */
export function slabCondition(s: SlabInfo): string {
  const g = clean(s.grade);
  const base = g ? `${s.company} ${g}` : s.company;
  return s.autoGrade ? `${base} · Auto ${clean(s.autoGrade)}` : base;
}

/** The card name stored in inventory, in Card Ladder's style: "2023 Topps Chrome Elly De La Cruz #12 Refractor PSA 10". */
export function slabCardName(s: SlabInfo): string {
  const num = clean(s.cardNumber);
  const parts = [clean(s.year), clean(s.set), clean(s.subject), num ? `#${num.replace(/^#/, '')}` : '', clean(s.variety), slabCondition(s)];
  return parts.filter(Boolean).join(' ');
}

/** What a photo of an ungraded card shows. */
export interface RawCardInfo {
  year: string | null;
  set: string | null;
  subject: string | null;
  cardNumber: string | null;
  variety: string | null;
  /** Print run as stamped, e.g. "12/99". */
  serial: string | null;
  autographed: boolean;
}

/** Inventory name for an ungraded card: "2018 Topps Update Juan Soto #US300 RC /99 Auto Raw". */
export function rawCardName(r: RawCardInfo): string {
  const num = clean(r.cardNumber).replace(/^#/, '');
  const run = clean(r.serial).match(/\/\s*(\d+)/)?.[1];
  const auto = r.autographed && !/\bauto/i.test(r.variety ?? '') ? 'Auto' : '';
  return [clean(r.year), clean(r.set), clean(r.subject), num ? `#${num}` : '', clean(r.variety), run ? `/${run}` : '', auto, 'Raw'].filter(Boolean).join(' ');
}

interface Matchable { cardName: string; subject: string | null; year: string | null; number: string | null; gradedCert: string | null; status: string }

/**
 * Ungraded cards on hand that could be the one in the photo: same player, and
 * the year and number agree wherever both are known. These are candidates for
 * the owner to pick from, never an automatic match.
 */
export function rawMatches<T extends Matchable>(r: RawCardInfo, cards: T[]): T[] {
  const flat = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const player = flat(r.subject);
  if (player.length < 4) return [];
  const year = r.year?.match(/(19|20)\d{2}/)?.[0] ?? null;
  const number = flat(r.cardNumber) || null;
  return cards
    .filter((c) => c.status === 'HOLDING' && !c.gradedCert && flat(`${c.subject ?? ''} ${c.cardName}`).includes(player))
    .map((c) => {
      const y = (c.year ?? c.cardName).match(/(19|20)\d{2}/)?.[0] ?? null;
      const n = flat(c.number ?? c.cardName.match(/#\s?([\w-]+)/)?.[1]) || null;
      if ((year && y && year !== y) || (number && n && number !== n)) return null;
      return { c, score: (year && y ? 1 : 0) + (number && n ? 2 : 0) };
    })
    .filter((x): x is { c: T; score: number } => x !== null && x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.c);
}
