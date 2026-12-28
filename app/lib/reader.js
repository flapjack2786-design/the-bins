// Runs inside a search results page. Must stay one self-contained function.
module.exports = function readPage(site) {
  const money = s => { const m = (s || '').replace(/,/g, '').match(/\$\s?(\d+(?:\.\d+)?)/); return m ? +m[1] : null; };
  const clean = s => (s || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060]/g, '').replace(/\s+/g, ' ').trim();
  const pic = el => { const i = el.querySelector('img'); return i ? i.getAttribute('src') || i.dataset.src || '' : ''; };
  const out = [];
  const add = o => { if (o.url && o.title && o.price != null) out.push({ site, brand: '', size: '', cond: '', slug: '', ship: null, offer: false, ...o, id: `${site}:${o.id}` }); };
  try {
    if (site === 'ebay') for (const c of document.querySelectorAll('li.s-card[data-listingid]')) {
      const te = c.querySelector('.s-card__title'); if (!te) continue;
      const tc = te.cloneNode(true); tc.querySelectorAll('.clipped').forEach(x => x.remove());
      const title = clean(tc.textContent).replace(/^new listing\s*/i, '');
      if (/^shop on ebay$/i.test(title)) continue;
      const rows = [...c.querySelectorAll('.s-card__attribute-row')].map(x => clean(x.textContent));
      const subs = [...c.querySelectorAll('.s-card__subtitle')].map(x => clean(x.textContent));
      const s = rows.find(r => /delivery|shipping/i.test(r) && (/free/i.test(r) || /\$/.test(r)));
      const sz = subs.map(x => x.match(/^Size\s+(.+?)(?:\s·|$)/i)).find(Boolean);
      add({ id: c.dataset.listingid, title, price: money(c.querySelector('.s-card__price')?.textContent),
        ship: s ? (/free/i.test(s) && !/\$/.test(s) ? 0 : money(s)) : null,
        size: sz ? sz[1] : '', cond: subs.find(x => /new|owned|refurb|parts/i.test(x) && !/^size/i.test(x)) || '',
        offer: rows.some(r => /best offer/i.test(r)), img: pic(c), url: `https://www.ebay.com/itm/${c.dataset.listingid}` });
    }
    if (site === 'poshmark') for (const c of document.querySelectorAll('div[data-et-name="listing"][data-et-prop-listing_id]')) {
      const a = c.querySelector('a[href*="/listing/"]'); if (!a) continue;
      const lines = c.innerText.split('\n').map(clean).filter(Boolean), at = lines.findIndex(l => /^\$/.test(l));
      const sz = at < 0 ? '' : lines.slice(at + 1).find(l => !/^\$/.test(l)) || '';
      add({ id: c.dataset.etPropListing_id, title: clean(c.querySelector('img')?.alt) || lines[0], price: at < 0 ? null : money(lines[at]),
        size: sz, cond: lines.some(l => /^NWT$/i.test(l)) ? 'New with tags' : '', offer: true, img: pic(c),
        slug: a.getAttribute('href').split('/').pop(), url: new URL(a.getAttribute('href'), location.origin).href });
    }
    if (site === 'vinted') for (const c of document.querySelectorAll('[data-testid="grid-item"]')) {
      const a = c.querySelector('a[href*="/items/"]'); if (!a) continue;
      const alt = clean(c.querySelector('img')?.alt || a.title || a.textContent);
      const get = k => (alt.match(new RegExp(`, ${k}: (.*?)(?=, (?:brand|condition|size): |, [\\d.,]+ \\$|$)`)) || [])[1] || '';
      const p = (alt.match(/\d[\d.,]* \$/g) || []).map(x => parseFloat(x.replace(/,/g, '')));
      const seen = (c.innerText.match(/\$[\d.,]+/g) || []).map(money);
      const pr = p.length >= 2 ? p.slice(-2) : seen, path = a.getAttribute('href').split('?')[0];
      add({ id: (path.match(/items\/(\d+)/) || [])[1], title: alt.split(/, (?:brand|condition|size): /)[0], brand: get('brand'), cond: get('condition'), size: get('size'),
        price: pr[0] ?? null, withFee: pr[1] ?? pr[0], offer: true, img: pic(c), slug: path.split('/').pop().replace(/^\d+-/, ''), url: new URL(path, location.origin).href });
    }
    if (site === 'depop') for (const c of document.querySelectorAll('[data-product-card]')) {
      const a = c.querySelector('a[href*="/products/"]'); if (!a) continue;
      const path = a.getAttribute('href').split('?')[0], slug = path.split('/').filter(Boolean).pop();
      const d = [...c.querySelectorAll('[data-product-card-details] p')].map(x => clean(x.textContent));
      const pr = [...c.querySelectorAll('[data-product-card-price] span')].filter(x => !x.children.length && !/original/i.test(x.className) && !x.closest('[class*="original" i]'));
      add({ id: slug, title: clean(c.querySelector('img')?.alt) || slug.replace(/-/g, ' '), brand: d[0] || '', size: d[1] || '',
        price: money(pr.map(x => x.textContent).find(x => /\$/.test(x))), offer: true, img: pic(c), slug, url: new URL(path, location.origin).href });
    }
  } catch (e) { return { items: out, error: String(e) }; }
  const body = (document.body?.innerText || '').slice(0, 1500);
  const wall = !out.length && /captcha|robot|verify (you|that)|are you human|pardon our interruption|access denied|just a moment|unusual (traffic|activity)|checking your browser|security (check|measure)/i.test(`${document.title} ${body}`);
  return { items: out, wall, ready: document.readyState };
}
