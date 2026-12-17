/**
 * Shared client for eBay's current Buy Browse API (OAuth client-credentials).
 *
 * This is the ONLY eBay integration in the app that still works — the legacy
 * Finding API (`svcs.ebay.com/services/search/FindingService/v1`) this app
 * previously relied on for "sold listings" is retired and returns HTTP 418
 * regardless of credentials. Browse API only exposes ACTIVE listings (asking
 * prices — fixed-price, auction, or best-offer), never completed sales.
 * Every caller MUST treat these as asking prices, not comps, in any UI copy.
 */

export type BuyingOption = 'FIXED_PRICE' | 'AUCTION' | 'BEST_OFFER' | 'UNKNOWN';

export interface EbayActiveListing {
  externalId: string | null;
  title: string;
  price: number;
  currency: string;
  url: string | null;
  imageUrl: string | null;
  condition: string;
  buyingOptions: BuyingOption[];
  isAuction: boolean;
  listedAt: Date | null;
  sellerFeedbackScore: number | null;
  sellerFeedbackPct: number | null;
}

interface TokenCache {
  token: string;
  expiresAt: number;
}

let _tokenCache: TokenCache | null = null;

/** Upgrade an eBay thumbnail (typically s-l225) to the full-resolution s-l1600 asset. */
export function upgradeEbayImage(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.replace(/s-l\d+(\.(jpg|png|jpeg))/i, 's-l1600$1');
}

async function getAppToken(): Promise<string | null> {
  const appId = process.env.VERCEL_ENV === 'preview' ? undefined : process.env.EBAY_APP_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!appId || !clientSecret) return null;

  if (_tokenCache && _tokenCache.expiresAt > Date.now() + 30_000) {
    return _tokenCache.token;
  }

  const credentials = Buffer.from(`${appId}:${clientSecret}`).toString('base64');
  try {
    const res = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'https://api.ebay.com/oauth/api_scope',
      }),
    });
    if (!res.ok) {
      console.warn(`[ebayBrowse] OAuth token request failed: ${res.status}`);
      return null;
    }
    const data = await res.json();
    if (typeof data.access_token !== 'string') return null;

    _tokenCache = {
      token: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in ?? 7200) * 1000),
    };
    return _tokenCache.token;
  } catch (e) {
    console.warn('[ebayBrowse] OAuth error:', e instanceof Error ? e.message : e);
    return null;
  }
}

function parseBuyingOptions(raw: unknown): BuyingOption[] {
  if (!Array.isArray(raw)) return ['UNKNOWN'];
  const valid: BuyingOption[] = ['FIXED_PRICE', 'AUCTION', 'BEST_OFFER'];
  const opts = raw.filter((o): o is BuyingOption => valid.includes(o));
  return opts.length ? opts : ['UNKNOWN'];
}

/**
 * Search eBay's current active-listings inventory (Sports Trading Cards
 * category). Returns [] on any failure — callers decide the fallback.
 */
export async function searchActiveListings(
  query: string,
  opts: { limit?: number } = {}
): Promise<EbayActiveListing[]> {
  const token = await getAppToken();
  if (!token) return [];

  const params = new URLSearchParams({
    q: query,
    category_ids: '212', // Sports Trading Cards
    limit: String(opts.limit ?? 50),
  });

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetch(`https://api.ebay.com/buy/browse/v1/item_summary/search?${params}`, {
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      console.warn(`[ebayBrowse] search failed: ${res.status}`);
      return [];
    }

    const data = await res.json();
    const items: Record<string, unknown>[] = data?.itemSummaries ?? [];

    return items
      .map((item): EbayActiveListing | null => {
        const price = parseFloat((item.price as { value?: string } | undefined)?.value ?? '0');
        if (!price || price <= 0) return null;

        const seller = item.seller as { feedbackScore?: number; feedbackPercentage?: string } | undefined;

        return {
          externalId: (item.legacyItemId as string) ?? (item.itemId as string) ?? null,
          title: (item.title as string) ?? '',
          price: Math.round(price * 100) / 100,
          currency: (item.price as { currency?: string } | undefined)?.currency ?? 'USD',
          url: (item.itemWebUrl as string) ?? null,
          imageUrl: upgradeEbayImage((item.image as { imageUrl?: string } | undefined)?.imageUrl),
          condition: (item.condition as string) ?? 'Unknown',
          buyingOptions: parseBuyingOptions(item.buyingOptions),
          isAuction: Array.isArray(item.buyingOptions) && (item.buyingOptions as string[]).includes('AUCTION'),
          listedAt: item.itemCreationDate ? new Date(item.itemCreationDate as string) : null,
          sellerFeedbackScore: seller?.feedbackScore ?? null,
          sellerFeedbackPct: seller?.feedbackPercentage ? parseFloat(seller.feedbackPercentage) : null,
        };
      })
      .filter((x): x is EbayActiveListing => x !== null);
  } catch (e) {
    console.warn('[ebayBrowse] search error:', e instanceof Error ? e.message : e);
    return [];
  }
}
