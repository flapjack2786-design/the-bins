import { SITES, DEFAULT_SHIP, searchUrl, soldUrl, arrange } from './core.js';

const $ = id => document.getElementById(id), call = window.bins.call, store = { set: o => call('save', o) }, nap = ms => new Promise(r => setTimeout(r, ms));
const usd = n => '$' + n.toFixed(2);
const el = (t, p = {}, ...kids) => { const e = Object.assign(document.createElement(t), p); e.append(...kids.filter(k => k != null)); return e; };
const S = { q: '', items: new Map(), state: {}, on: Object.keys(SITES), next: {}, run: 0, busy: false, hidden: new Set(), before: null, saved: [], ship: { ...DEFAULT_SHIP } };
const PAGES = 3, ENOUGH = 25, FIELDS = ['size', 'max', 'min', 'skip', 'noKids', 'exact'];
const getF = () => Object.fromEntries(FIELDS.map(k => [k, $(k).type === 'checkbox' ? $(k).checked : $(k).value]));
const setF = f => FIELDS.forEach(k => { if (f?.[k] !== undefined) $(k)[$(k).type === 'checkbox' ? 'checked' : 'value'] = f[k]; });
const filters = () => { const f = getF(); return { ...f, max: +f.max || 0, min: +f.min || 0, q: S.q, sites: S.on, hidden: S.hidden }; };

/* ---------- reading ---------- */
async function digSite(site, run, alive) {
  const st = S.state[site] = { busy: true };
  try {
    for (let n = 0; n < PAGES && alive(); n++) {
      const nx = S.next[site] ||= { page: 1, from: 0 };
      if (nx.end) break;
      if (n) await nap(700);
      const url = searchUrl(site, S.q, { ...nx, min: filters().min }), r = await call('read', site, url, run);
      if (!alive() || r.stopped) return;
      if (r.wall) { st.wall = url; break; }
      if (r.slow) { if (!n) st.slow = url; break; }
      let fresh = 0, top = 0;
      for (const i of r.items) { if (!S.items.has(i.id)) fresh++; S.items.set(i.id, i); top = Math.max(top, i.price); }
      nx.page++;
      if (site === 'depop') nx.from = top > nx.from ? top : Math.floor(nx.from) + 1;
      if (!fresh) nx.end = true;
      paint();
      if (nx.end || arrange([...S.items.values()].filter(i => i.site === site), { ...filters(), sites: null }, S.ship).list.length >= ENOUGH * S.depth) break;
    }
  } catch (e) { console.warn(site, e); st.slow ||= SITES[site].home; }
  finally { st.busy = false; if (alive()) paint(); }
}
async function digAll(sites) {
  const run = S.run = await call('begin'), alive = () => run === S.run;
  S.busy = true; sites.forEach(s => S.state[s] = { busy: true }); paint();
  await Promise.all(sites.map(s => digSite(s, run, alive)));
  if (!alive()) return;
  call('end', run); S.busy = false; paint();
  const k = S.q.toLowerCase(), old = S.seen[k] || [];
  delete S.seen[k]; S.seen[k] = [...new Set([...S.items.keys(), ...old])].slice(0, 1500);
  S.seen = Object.fromEntries(Object.entries(S.seen).slice(-30)); store.set({ seen: S.seen });
}
function dig(deeper) {
  const q = $('q').value.trim(); if (!q) return $('q').focus();
  if (deeper === true) S.depth++;
  else { Object.assign(S, { q, items: new Map(), next: {}, state: {}, depth: 1 }); const was = S.seen[q.toLowerCase()]; S.before = was ? new Set(was) : null; scrollTo(0, 0); store.set({ lastQ: q }); }
  return digAll([...S.on]);
}

/* ---------- drawing ---------- */
function paintSites(list = []) {
  $('sites').replaceChildren(...Object.entries(SITES).map(([k, s]) => {
    const on = S.on.includes(k), st = S.state[k] || {}, n = list.filter(i => i.site === k || i.also.some(a => a.site === k)).length;
    const say = !on ? 'off' : st.busy ? (n ? `${n}, still digging` : 'digging') : st.wall ? 'needs you' : st.slow ? "didn't load" : S.q ? `${n}` : '';
    const b = el('button', { type: 'button', className: `site${on && st.busy ? ' busy' : ''}`, onclick: () => { S.on = on ? S.on.filter(x => x !== k) : [...S.on, k]; store.set({ on: S.on }); paint(); } }, s.name, say ? el('small', { textContent: say }) : null);
    b.style.setProperty('--c', `var(--${k})`); b.setAttribute('aria-pressed', on); return b;
  }));
}
function card(i) {
  const link = p => el('a', { href: i.url, target: '_blank', rel: 'noreferrer', ...p }), t = i.t;
  const parts = [usd(i.price), t.ship == null ? 'shipping not shown' : t.ship === 0 ? 'free shipping' : `${usd(t.ship)} shipping${t.est ? ' (guess)' : ''}`];
  if (t.fee > 0.005) parts.push(`${usd(t.fee)} fee`);
  const shot = link({ className: 'shot', tabIndex: -1 }); if (i.img) shot.append(el('img', { src: i.img, loading: 'lazy', alt: '', referrerPolicy: 'no-referrer' }));
  const tag = el('div', { className: 'tag' }, el('b', { textContent: usd(t.sum) }), el('span', { textContent: SITES[i.site].name })); tag.style.setProperty('--c', `var(--${i.site})`);
  return el('article', { className: 'item' }, shot, tag,
    S.before && !S.before.has(i.id) ? el('span', { className: 'new', textContent: 'New' }) : null,
    el('h2', {}, link({ textContent: i.title, title: i.title })), el('p', { textContent: parts.join(' + ') }),
    el('p', { textContent: [i.size ? `Size ${i.size}` : 'Size not shown', i.cond].filter(Boolean).join(', ') }),
    i.also.length ? el('p', { className: 'also' }, 'Also on ', ...i.also.flatMap((a, n) => [n ? ', ' : '', el('a', { href: a.url, target: '_blank', rel: 'noreferrer', textContent: `${SITES[a.site].name} ${usd(a.t.sum)}` })])) : null,
    el('div', { className: 'acts' }, el('a', { href: soldUrl(i.title), target: '_blank', rel: 'noreferrer', textContent: 'What it sells for' }),
      el('button', { type: 'button', textContent: 'Hide', onclick: () => { S.hidden.add(i.id); store.set({ hidden: [...S.hidden].slice(-3000) }); paint(); } })));
}
function paint() {
  const { list, cut } = arrange(S.items.values(), filters(), S.ship); paintSites(list);
  $('grid').replaceChildren(...list.slice(0, 300).map(card));
  const n = $('note'); n.replaceChildren();
  if (!S.q) n.textContent = 'Search once and get all four sites in one list, cheapest total first.';
  else {
    if (list.length) n.append(`${list.length} found, cheapest total first.`); else n.append(S.busy ? 'Digging through all the bins…' : 'Nothing matched. Try fewer words, or untick a filter.');
    const c = [cut.kids && `${cut.kids} kids' items`, cut.bait && `${cut.bait} wholesale bait`, cut.off && `${cut.off} that don't fit`].filter(Boolean); if (c.length) n.append(` Hidden: ${c.join(', ')}.`);
    for (const k of S.on) { const st = S.state[k] || {}; if (!st.wall && !st.slow) continue;
      n.append(' ', el('button', { type: 'button', textContent: st.wall ? `${SITES[k].name} wants to check you're human` : `${SITES[k].name} didn't load`, onclick: () => call('visit', k, st.wall || st.slow) }), st.wall ? '. Open it, finish the check, then close that window.' : '. Open it to see why. Closing that window tries again.'); }
  }
  $('more').hidden = !S.q || S.busy || !S.items.size || S.on.every(s => S.next[s]?.end);
  $('go').textContent = S.busy ? 'Digging' : 'Dig';
}
function paintSaved() {
  $('saved').replaceChildren(...S.saved.map((s, n) => el('span', {},
    el('button', { type: 'button', textContent: s.q + (s.f.size ? `, ${s.f.size}` : '') + (s.f.max ? `, under $${s.f.max}` : ''), onclick: () => { $('q').value = s.q; setF(s.f); dig(); } }),
    el('button', { type: 'button', textContent: '×', ariaLabel: `Remove ${s.q}`, onclick: () => { S.saved.splice(n, 1); store.set({ saved: S.saved }); paintSaved(); } }))));
}

/* ---------- start ---------- */
const { store: mem, status } = await call('load'); S.seen = mem.seen || {};
if (mem.on) S.on = mem.on; S.hidden = new Set(mem.hidden || []); S.saved = mem.saved || []; Object.assign(S.ship, mem.ship); if (mem.f) setF(mem.f);
for (const k of Object.keys(DEFAULT_SHIP)) { $('ship-' + k).value = S.ship[k]; $('ship-' + k).oninput = e => { S.ship[k] = +e.target.value || 0; store.set({ ship: S.ship }); paint(); }; }
FIELDS.forEach(k => $(k).addEventListener('input', () => { store.set({ f: getF() }); paint(); }));
$('form').onsubmit = e => { e.preventDefault(); dig(); };
$('more').onclick = () => dig(true);
$('save').onclick = () => { const q = $('q').value.trim(); if (!q) return $('q').focus(); S.saved = [{ q, f: getF() }, ...S.saved.filter(s => s.q.toLowerCase() !== q.toLowerCase())].slice(0, 20); store.set({ saved: S.saved }); paintSaved(); };
paintSaved(); paint();
if (mem.lastQ) { $('q').value = mem.lastQ; $('q').select(); }
function paintStatus(s) {
  $('bar').hidden = !s.ready; $('bar').replaceChildren();
  if (s.ready) $('bar').append(`Version ${s.ready} is ready. It installs itself when you're not using the app.`, el('button', { type: 'button', textContent: 'Restart now', onclick: () => call('restart') }));
  $('foot').replaceChildren(`Version ${s.version}. ${s.text}. `, el('button', { type: 'button', textContent: 'Check for updates', onclick: () => call('check') }));
}
paintStatus(status);
window.bins.on((n, d) => {
  if (n === 'status') paintStatus(d);
  if (n === 'visited' && S.q && S.on.includes(d)) { if (S.busy) return; digAll([d]); }
});
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && ['f', 'l', 'k'].includes(e.key)) { e.preventDefault(); scrollTo(0, 0); $('q').focus(); $('q').select(); } });
