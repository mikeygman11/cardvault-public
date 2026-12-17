import { createHash } from 'node:crypto';
import Papa from 'papaparse';
import { parseCardLadder, type ClExport } from './cardLadder';

export const exportName = /^(Collection|Sold) - Card Ladder(?: \(\d+\))?\.csv$/i;

export function inspectDownload(name: string, bytes: Buffer) {
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd();
  const csv = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy' });
  const data = parseCardLadder(text);
  const expected = exportName.exec(name)?.[1].toLowerCase();
  const amount = data.kind === 'sold' ? 'Sold Price' : 'Current Value';
  if (expected !== data.kind || csv.errors.length || !csv.meta.fields?.includes(amount) ||
      !data.rows.length || data.skipped || data.rows.some(r => !r.cardName) ||
      (data.kind === 'sold' && data.rows.some(r => !r.dateSold))) {
    throw Error('Incomplete or unexpected Card Ladder file');
  }
  return { data, hash: createHash('sha256').update(text).digest('hex') };
}

// A download counter can be reused for PC. Compare card identities, never filenames or prices.
export function identities(data: ClExport) {
  return new Set(data.rows.map(r => createHash('sha256')
    .update(JSON.stringify([r.cardName, r.dateAcquired, r.gradedCert, 'dateSold' in r ? r.dateSold : null]))
    .digest('hex')));
}

export function resemblesGeneral(data: ClExport, reference: string[]) {
  const keys = identities(data);
  const hits = reference.filter(k => keys.has(k)).length;
  return hits >= 10 && hits >= Math.max(reference.length, keys.size) * 0.6;
}

export type Candidate = { name: string; time: number; hash: string; kind: ClExport['kind'] };

export function latestPair(files: Candidate[]) {
  const latest = [...files].sort((a, b) => b.time - a.time);
  const collection = latest.find(f => f.kind === 'collection');
  const sold = latest.find(f => f.kind === 'sold');
  if (!collection || !sold || Math.abs(collection.time - sold.time) > 15 * 60_000) return null;
  return { collection, sold, id: collection.hash + '-' + sold.hash };
}
