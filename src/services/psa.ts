/**
 * PSA Certification Lookup
 *
 * PSA exposes a public cert check at:
 *   https://api.psacard.com/publicapi/cert/GetByCertNumber/{cert}
 *
 * This endpoint typically requires an API key (PSA_API_KEY env var).
 * Without a key, we return a graceful "no key" response so the UI
 * can still show the cert number the user entered and prompt them
 * to add their key.
 *
 * PSA API key: https://www.psacard.com/publicapi
 */
import { envValue } from '@/lib/serviceAuth';

export interface PSACert {
  certNumber: string;
  grade: string;           // e.g. "NM-MT 8"
  gradeNum: string;        // e.g. "8"
  gradeLabel: string;      // e.g. "NM-MT"
  subject: string;         // player name per PSA
  year: string;
  brand: string;           // set name
  series: string;
  cardNumber: string;
  variety: string;         // e.g. "RC", "SP", "AUTO"
  qualifier: string | null;// e.g. "OC" (off-center), "MK" (mark), null if clean
  popTotal: number | null;
  popHigher: number | null; // pop at higher grades
}

export type PSAResult =
  | { ok: true; cert: PSACert }
  | { ok: false; reason: 'not_found' | 'no_key' | 'api_error' | 'rate_limited'; message: string };

export async function lookupPSACert(certNumber: string): Promise<PSAResult> {
  const apiKey = envValue('PSA_API_KEY');

  if (!apiKey) {
    return {
      ok: false,
      reason: 'no_key',
      message: 'PSA lookups need a free PSA API token (PSA_API_KEY). See Settings → Setup checklist.',
    };
  }

  const cleanCert = certNumber.replace(/\D/g, '').slice(0, 10);
  if (!cleanCert) {
    return { ok: false, reason: 'not_found', message: 'Invalid cert number' };
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);

    const res = await fetch(
      `https://api.psacard.com/publicapi/cert/GetByCertNumber/${cleanCert}`,
      {
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      }
    );
    clearTimeout(timer);

    if (res.status === 404) {
      return { ok: false, reason: 'not_found', message: `Cert #${cleanCert} not found in PSA registry` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: 'no_key', message: 'PSA rejected the API token (PSA_API_KEY). Get a new one at psacard.com/publicapi.' };
    }
    if (res.status === 429) {
      return { ok: false, reason: 'rate_limited', message: "PSA's daily lookup limit was reached (100/day on the free plan). Try again tomorrow, or read the label instead." };
    }
    if (!res.ok) {
      return { ok: false, reason: 'api_error', message: `PSA API returned ${res.status}` };
    }

    const data = await res.json();
    const c = data?.PSACert ?? data;

    if (!c?.CertNumber) {
      return { ok: false, reason: 'not_found', message: 'No cert data in PSA response' };
    }

    // Parse grade string like "NM-MT 8" into parts
    const gradeStr: string = c.Grade ?? '';
    const gradeMatch = gradeStr.match(/^(.*?)\s+(\d+(?:\.\d+)?)$/);

    return {
      ok: true,
      cert: {
        certNumber:  String(c.CertNumber),
        grade:       gradeStr,
        gradeNum:    gradeMatch?.[2] ?? gradeStr,
        gradeLabel:  gradeMatch?.[1] ?? gradeStr,
        subject:     c.Subject ?? '',
        year:        String(c.Year ?? ''),
        brand:       c.Brand ?? '',
        series:      c.Series ?? '',
        cardNumber:  c.CardNumber ?? '',
        variety:     c.Variety ?? '',
        qualifier:   c.Qualifier || null,
        popTotal:    c.TotalPopulation ?? null,
        popHigher:   c.PopulationHigher ?? c.TotalPopulationHigher ?? null,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: 'api_error', message: `PSA lookup failed: ${msg}` };
  }
}

/** Parse a grade label into a numeric grade (0-10) for comparisons */
export function gradeToNumber(grade: string): number {
  const g = grade.toLowerCase();
  if (g.includes('10') || g.includes('gem'))   return 10;
  if (g.includes('9.5'))                        return 9.5;
  if (g.includes('9') || g.includes('mint'))   return 9;
  if (g.includes('8') || g.includes('nm'))     return 8;
  if (g.includes('7') || g.includes('ex-mt'))  return 7;
  if (g.includes('6') || g.includes('ex'))     return 6;
  if (g.includes('5') || g.includes('vg-ex'))  return 5;
  if (g.includes('4') || g.includes('vg'))     return 4;
  if (g.includes('3') || g.includes('good'))   return 3;
  if (g.includes('2') || g.includes('fair'))   return 2;
  if (g.includes('1') || g.includes('poor'))   return 1;
  return 0;
}

/** Premium multiplier: PSA 10 vs PSA 9 ratio (varies by era) */
export function popPremium(popTotal: number | null): number {
  if (!popTotal) return 1.0;
  if (popTotal < 20)   return 1.5;  // ultra low pop — big premium
  if (popTotal < 100)  return 1.25;
  if (popTotal < 500)  return 1.10;
  if (popTotal < 2000) return 1.05;
  return 1.0;                        // high pop — no premium
}
