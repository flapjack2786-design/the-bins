// Pure logic: URLs, matching, totals, grouping. No browser APIs, so it can be tested in Node.
export const SITES = {
  ebay: { name: 'eBay', home: 'https://www.ebay.com/' },
  vinted: { name: 'Vinted', home: 'https://www.vinted.com/' },
  poshmark: { name: 'Poshmark', home: 'https://poshmark.com/' },
  depop: { name: 'Depop', home: 'https://www.depop.com/' },
};
export const DEFAULT_SHIP = { vinted: 5, poshmark: 6.49, depop: 5.5 };

// page starts at 1. For Depop, `from` is the price to continue at (it has no page numbers).
export function searchUrl(site, q, { page = 1, min = 0, from = 0 } = {}) {
  const e = encodeURIComponent(q.trim());
  if (site === 'ebay')
    return `https://www.ebay.com/sch/i.html?_nkw=${e}&_sop=15&LH_BIN=1&LH_PrefLoc=1&_ipg=120${min ? `&_udlo=${min}` : ''}${page > 1 ? `&_pgn=${page}` : ''}`;
  if (site === 'vinted')
    return `https://www.vinted.com/catalog?search_text=${e}&order=price_low_to_high${min ? `&price_from=${min}&currency=USD` : ''}${page > 1 ? `&page=${page}` : ''}`;
  if (site === 'poshmark')
    return `https://poshmark.com/search?query=${e}&sort_by=price_asc&availability=available${page > 1 ? `&max_id=${page}` : ''}`;
  const lo = Math.max(min, from);
  return `https://www.depop.com/search/?q=${e}&sort=priceAscending${lo ? `&priceMin=${lo}` : ''}`;
}
export const soldUrl = t =>
  `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(t.replace(/[^\w\s'&-]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 7).join(' '))}&LH_Sold=1&LH_Complete=1&_sop=13`;

const SAME = [
  ['hoodie', 'hoody', 'hooded', 'sweatshirt'], ['tee', 'tshirt', 'shirt'], ['jean', 'denim'],
  ['pant', 'trouser'], ['crewneck', 'crew', 'sweatshirt'], ['sneaker', 'shoe'], ['hat', 'cap'],
  ['gray', 'grey'], ['quarterzip', '14', 'quarter'], ['vintage', 'vtg'],
];
const stem = w => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w);
export const words = s => (s || '').toLowerCase().replace(/t-shirt/g, 'tshirt').replace(/['’]s?\b/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).map(stem);
const STOP = new Set(['the', 'a', 'and', 'for', 'of', 'in', 'with', 'men', 'women', 'mens', 'womens', 'size']);

export function matches(item, q) {
  const want = [...new Set(words(q))].filter(w => !STOP.has(w));
  if (!want.length) return true;
  const list = words(`${item.title} ${item.brand} ${item.slug}`);
  const have = new Set(list), joined = list.join('');
  const hit = w => have.has(w) || (w.length > 4 && joined.includes(w))
    || SAME.some(g => g.includes(w) && g.some(x => have.has(x)));
  const n = want.filter(hit).length;
  // Depop search results don't carry the seller's own title, so half the words is enough there.
  return item.site === 'depop' ? n >= Math.ceil(want.length / 2) : n === want.length;
}

export function isKids(item) {
  const t = `${item.title} ${item.slug}`.toLowerCase().replace(/-/g, ' '), s = item.size || '';
  return /\b(girls|boys|youth|toddler|kids?|baby|infant|newborn|children'?s?|onesie)\b/.test(t)
    || /\b\d{1,2}t\b|\b\d{1,2}\s*(m|mo|mos|months?)\b/i.test(t)
    || /\((boy|girl)\)|\d\s*T\b|\d\s*M\b|months?|years?|newborn|\bkids?\b/i.test(s)
    || /^(XS|S|M|L|XL)\s+\d+\s*\/\s*\d+$/i.test(s) || /^(XS|S|M|L|XL)\s*\(\d+(\s*[-/]\s*\d+)?\)$/i.test(s);
}

// Depop is full of $1-5 "wholesale bundle" bait posts that aren't the item in the photo.
export const isBait = i => /whol\w*(?:sale|9le|ple)|vintage by the|\b(?:dm|message) (?:me )?(?:for|to) (?:price|order)|not for sale|do not buy/i.test(`${i.title} ${i.slug}`.replace(/-/g, ' '));

const SIZE = { small: 's', medium: 'm', large: 'l', xlarge: 'xl', '2xl': 'xxl', '3xl': 'xxxl', xsmall: 'xs' };
const normSize = s => (s || '').toLowerCase().replace(/x[\s-]+(?=large|small|l\b)/g, 'x').split(/[^a-z0-9.]+/).filter(Boolean).map(x => SIZE[x] || x);
export function sizeOk(item, want) {
  const w = normSize(want);
  if (!w.length || !item.size) return true; // unknown size stays in, shown as unknown
  const h = normSize(item.size);
  return w.some(x => h.includes(x));
}

export function total(item, ship = DEFAULT_SHIP) {
  if (item.site === 'ebay') return item.ship == null ? { sum: item.price, ship: null, est: true } : { sum: item.price + item.ship, ship: item.ship, est: false };
  const s = Number(ship[item.site] ?? 0);
  const fee = item.site === 'depop' ? item.price * 0.05 + 1 : (item.withFee ?? item.price) - item.price;
  return { sum: item.price + fee + s, ship: s, fee, est: true };
}

const key = t => words(t).join(' ');
// Filters, prices, folds the same item cross-posted on several sites into one, sorts cheapest first.
export function arrange(items, f, ship) {
  const cut = { kids: 0, off: 0, bait: 0 };
  const skip = (f.skip || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const kidQuery = /\b(girls|boys|youth|toddler|kids?|baby)\b/i.test(f.q);
  const out = [];
  for (const i of items) {
    if (f.sites && !f.sites.includes(i.site)) continue;
    if (f.hidden?.has(i.id)) continue;
    if (isBait(i) && !/wholesale|bundle/i.test(f.q)) { cut.bait++; continue; }
    if (f.exact && !matches(i, f.q)) { cut.off++; continue; }
    if (f.noKids && !kidQuery && isKids(i)) { cut.kids++; continue; }
    const text = `${i.title} ${i.brand} ${i.slug.replace(/-/g, ' ')}`.toLowerCase();
    if (skip.some(s => text.includes(s)) || !sizeOk(i, f.size)) { cut.off++; continue; }
    const t = total(i, ship);
    if ((f.max && t.sum > f.max) || (f.min && i.price < f.min)) { cut.off++; continue; }
    out.push({ ...i, t, also: [] });
  }
  out.sort((a, b) => a.t.sum - b.t.sum || a.price - b.price);
  const byKey = new Map(), list = [];
  for (const i of out) {
    const k = key(i.title), g = k.length > 22 ? byKey.get(k) : null;
    if (g && g.site !== i.site && !g.also.some(x => x.site === i.site)) { g.also.push(i); continue; }
    if (!g) byKey.set(k, i);
    list.push(i);
  }
  return { list, cut };
}
