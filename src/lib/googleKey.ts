/**
 * Google service-account credentials from Vercel env vars, forgiving how they
 * were pasted. A PEM key's line breaks are routinely mangled on the way into
 * a single-line field (literal "\n", double-escaped "\\n", spaces, quotes),
 * so the key is rebuilt from its base64 body into canonical PEM.
 *
 * Accepts either GOOGLE_SERVICE_ACCOUNT_JSON (the whole downloaded JSON file,
 * easiest) or GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.
 */

export class GoogleKeyError extends Error {}

export function normalizePrivateKey(raw: string): string {
  let s = raw.trim();
  // A whole JSON file (or just the "private_key": "..." line) pasted in.
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      if (typeof j.private_key === 'string') s = j.private_key;
    } catch {
      /* fall through to the text cleanup */
    }
  }
  const m = s.match(/"private_key"\s*:\s*"([^"]+)"/);
  if (m) s = m[1];
  s = s.replace(/^["'`]+|["'`,]+$/g, '').replace(/\\\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '');

  const pem = s.match(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/);
  if (!pem) {
    if (/BEGIN|END/.test(s)) {
      throw new GoogleKeyError('The private key is cut off: it needs both the "-----BEGIN PRIVATE KEY-----" and the "-----END PRIVATE KEY-----" lines.');
    }
    const body = s.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=]{200,}$/.test(body)) return wrap('PRIVATE KEY', body);
    throw new GoogleKeyError("That isn't a private key. Copy the private_key value from the JSON file, or paste the whole file into GOOGLE_SERVICE_ACCOUNT_JSON.");
  }
  const body = pem[2].replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(body) || body.length < 200) {
    throw new GoogleKeyError('The private key looks incomplete or has extra characters in it. Copy it again from the JSON file.');
  }
  return wrap(pem[1], body);
}

function wrap(type: string, body: string) {
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${type}-----\n${lines.join('\n')}\n-----END ${type}-----\n`;
}

export function googleCredentials(env: Record<string, string | undefined> = process.env): { email: string; key: string } | null {
  const json = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (json) {
    let j: { client_email?: string; private_key?: string };
    try {
      j = JSON.parse(json.replace(/^["'`]+|["'`]+$/g, ''));
    } catch {
      throw new GoogleKeyError('GOOGLE_SERVICE_ACCOUNT_JSON isn\'t valid JSON. Paste the entire downloaded file, from "{" to "}".');
    }
    if (!j.client_email || !j.private_key) throw new GoogleKeyError('GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key; is it the service-account key file?');
    return { email: j.client_email, key: normalizePrivateKey(j.private_key) };
  }
  const email = env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim().replace(/^["'`]+|["'`]+$/g, '');
  const rawKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !rawKey?.trim()) return null;
  return { email, key: normalizePrivateKey(rawKey) };
}
