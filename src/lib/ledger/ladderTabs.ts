import Papa from 'papaparse';
import { clDate, parseCardLadder } from './cardLadder';

export const ladderTabs = ['General Collection', 'General Sold', 'PC Collection', 'PC Sold'] as const;
export type LadderTab = typeof ladderTabs[number];

// These are import-only tabs. Reject automatic conversions that can lose
// leading zeros in certs, turn a card number into a date or change money.
export function ladderTab(title: LadderTab, data: unknown[][]) {
  const sold = title.endsWith(' Sold');
  const [header = [], ...rows] = data;
  const headers = header.map(h => String(h).trim().replace(/^\uFEFF/, ''));
  const required = ['Card', 'Quantity', 'Investment', 'Date Purchased', ...(sold ? ['Sold Price', 'Date Sold'] : ['Current Value'])];
  if (required.some(h => !headers.includes(h)) || headers.includes('Date Sold') !== sold ||
      new Set(headers).size !== headers.length) throw new Error(`Check the original Card Ladder headers on ${title}.`);
  if (rows.length > 10000) throw new Error(`Use a direct CSV upload for ${title}.`);
  const clean: string[][] = [];
  for (const [i, cells] of rows.entries()) {
    if (!cells.some(x => String(x ?? '').trim())) continue;
    const where = `${title}, row ${i + 2}`;
    if (cells.length > headers.length || cells.some(x => typeof x !== 'string' || x.trimStart().startsWith('='))) {
      throw new Error(`${where}. Import the original CSV with conversion to numbers, dates and formulas turned off.`);
    }
    const row = headers.map((_, j) => String(cells[j] ?? ''));
    const get = (h: string) => row[headers.indexOf(h)]?.trim() ?? '';
    if (!get('Card') || !/^[1-9]\d*$/.test(get('Quantity'))) throw new Error(`Check the card and quantity on ${where}.`);
    for (const h of ['Date Purchased', 'Date Sold']) {
      if (!get(h) && h !== 'Date Sold') continue;
      if (h === 'Date Sold' && !sold) continue;
      const day = clDate(get(h));
      if (!day || !/^\d{4}-(0[1-9]|1[012])-(0[1-9]|[12]\d|3[01])$/.test(day)) throw new Error(`Check ${h} on ${where}.`);
    }
    for (const h of ['Investment', sold ? 'Sold Price' : 'Current Value', 'Profit']) {
      const amount = get(h);
      if (!amount && (h === 'Current Value' || h === 'Profit')) continue;
      if (!/^(?:-?\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\(\$?\d+(?:\.\d+)?\))$/.test(amount)) {
        throw new Error(`Check ${h} on ${where}.`);
      }
    }
    clean.push(row);
  }
  if (!clean.length) throw new Error(`No cards on ${title}.`);
  const text = Papa.unparse([headers, ...clean]);
  if (text.length > 5 * 1024 * 1024) throw new Error(`Use a direct CSV upload for ${title}.`);
  const parsed = parseCardLadder(text);
  if (parsed.rows.length !== clean.length) throw new Error(`Check for incomplete cards on ${title}.`);
  return { fileName: title + '.csv', text, collection: title.startsWith('PC ') ? 'PC' as const : 'BUSINESS' as const };
}
