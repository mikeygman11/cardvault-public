/** How the owner writes players when typing fast → a word in the card's name. */
export const NICK: Record<string, string> = {
  wemby: 'wembanyama', bron: 'lebron', cags: 'caglianone', vlad: 'guerrero', btjr: 'thomas', miggy: 'cabrera', jram: 'ramirez',
  cmc: 'mccaffrey', tmac: 'mcmillan', tet: 'mcmillan', sga: 'gilgeous', shai: 'gilgeous', shohei: 'ohtani', ai: 'iverson',
  kat: 'towns', ant: 'edwards', jsn: 'njigba', vj: 'edgecombe', coop: 'flagg',
};

export interface SearchTerm { text: string; alt: string | null; id: number | null; amount: number | null }

/**
 * Split a typed search: "wemby purple" finds cards with both, in any order;
 * "#123" is a card number; "$350" is what it cost or went for.
 */
export function searchTerms(q: string): SearchTerm[] {
  return q.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8).map((w) => {
    const money = w.match(/^\$(\d+(?:\.\d{1,2})?)$/);
    const id = w.match(/^#?(\d{1,9})$/);
    return { text: w.replace(/^#/, ''), alt: NICK[w] ?? null, id: id ? Number(id[1]) : null, amount: money ? Number(money[1]) : null };
  });
}

/** The same matching over text already on the page. */
export function textMatches(q: string, text: string): boolean {
  const t = text.toLowerCase();
  return searchTerms(q).every((w) => t.includes(w.text) || (w.alt !== null && t.includes(w.alt)));
}
