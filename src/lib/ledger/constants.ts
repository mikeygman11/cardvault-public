/**
 * The one place to add a marketplace facilitator (same convention as card_pl's
 * db.py PLATFORM_FACILITATORS). These platforms collect and remit sales tax
 * for you, so sales there never count toward what you owe your state.
 */
export const PLATFORM_FACILITATORS = ['ebay', 'whatnot', 'collx', 'veriswap'] as const;

export const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  ebay: 'eBay',
  whatnot: 'Whatnot',
  collx: 'CollX',
  veriswap: 'Veriswap',
};

/** NJ combined rate; used to ESTIMATE tax on show sales with none recorded. */
export const DEFAULT_SALES_TAX_RATE = 6.625;

/** Default income-tax set-aside rate for the rough estimate (not tax advice). */
export const DEFAULT_INCOME_TAX_RATE = 25;

/** card_pl's heuristic for spotting a trade in Card Ladder's free-text notes. */
export const TRADE_KEYWORDS = /\btrad(e|ed|ing)\b|\bdeal\b|\bswap\b/i;

export function isPlatformVenue(venue: string | null | undefined): boolean {
  if (!venue) return false;
  const v = venue.toLowerCase();
  return PLATFORM_FACILITATORS.some((p) => v.includes(p));
}

/** Auto-guess who remits tax from the venue text (card_pl's infer_tax_remitted_by). */
export function inferTaxRemitter(venue: string | null | undefined): 'PLATFORM' | 'ME' {
  return isPlatformVenue(venue) ? 'PLATFORM' : 'ME';
}
