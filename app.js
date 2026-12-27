import { SITES, DEFAULT_SHIP, searchUrl, soldUrl, arrange } from './core.js';
import { readPage } from './reader.js';
import { startUpdates } from './update.js';

const $ = id => document.getElementById(id), store = chrome.storage.local, nap = ms => new Promise(r => setTimeout(r, ms));
const usd = n => '$' + n.toFixed(2);
const el = (t, p = {}, ...kids) => { const e = Object.assign(document.createElement(t), p); e.append(...kids.filter(k => k != null)); return e; };
const S = { q: '', items: new Map(), state: {}, on: Object.keys(SITES), next: {}, run: 0, busy: false, hidden: new Set(), before: null, saved: [], ship: { ...DEFAULT_SHIP } };
const PAGES = 3, ENOUGH = 25, FIELDS = ['size', 'max', 'min', 'skip', 'noKids', 'exact'];
const getF = () => Object.fromEntries(FIELDS.map(k => [k, $(k).type === 'checkbox' ? $(k).checked : $(k).value]));
const setF = f => FIELDS.forEach(k => { if (f?.[k] !== undefined) $(k)[$(k).type === 'checkbox' ? 'checked' : 'value'] = f[k]; });
const filters = () => { const f = getF(); return { ...f, max: +f.max || 0, min: +f.min || 0, q: S.q, sites: S.on, hidden: S.hidden }; };

/* ---------- reading ---------- */
async function readTab(tabId, site, alive, oldFirst) {
  const start = Date.now(); let last = -1, done = 0;
  while (Date.now() - start < 22000 && alive()) {
    await nap(450);
    let r, t;
    try { t = await chrome.tabs.get(tabId); r = (await chrome.scripting.executeScript({ target: { tabId }, func: readPage, args: [site] }))[0]?.result; }
    catch { if (!t) return { items: [], gone: true }; continue; }
    if (!r || t.pendingUrl || (oldFirst && r.items[0]?.id === oldFirst) && Date.now() - start < 6000) continue;
    if (r.items.length && r.items.length === last) return r;
    last = r.items.length;
    if (!r.items.length && t.status === 'complete') { done ||= Date.now(); if (Date.now() - done > (r.wall ? 6000 : 7000)) return r; }
  }
  return { items: [], slow: true };
}

async function digSite(site, win, alive, track) {
  const st = S.state[site] = { busy: true };
  let tab;
  try {
    for (let n = 0; n < PAGES && alive(); n++) {
      const nx = S.next[site] ||= { page: 1, from: 0 };
      if (nx.end) break;
      paintSites();
      const url = searchUrl(site, S.q, { ...nx, min: filters().min });
      let old;
      if (!tab) { tab = await chrome.tabs.create({ url, active: false, ...(win ? { windowId: win } : {}) }); track(tab.id); }
      else { old = S.lastFirst?.[site]; await nap(900); await chrome.tabs.update(tab.id, { url }); }
      const r = await readTab(tab.id, site, alive, old);
      if (!alive()) return;
      if (r.wall) { st.wall = url; break; }
      if (r.gone || r.slow) { if (n === 0) st.slow = url; break; }
      (S.lastFirst ||= {})[site] = r.items[0]?.id;
      let fresh = 0, top = 0;
      for (const i of r.items) { if (!S.items.has(i.id)) fresh++; S.items.set(i.id, i); top = Math.max(top, i.price); }
      nx.page++;
      if (site === 'depop') nx.from = top > nx.from ? top : Math.floor(nx.from) + 1;
      if (!fresh) nx.end = true;
      paint();
      if (nx.end || arrange([...S.items.values()].filter(i => i.site === site), { ...filters(), sites: null }, S.ship).list.length >= ENOUGH * (S.depth || 1)) break;
    }
  } catch (e) { console.warn(site, e); st.slow ||= SITES[site].home; }
  finally { st.busy = false; if (tab) chrome.tabs.remove(tab.id).catch(() => {}); if (alive()) paint(); }
}

async function dig(deeper) {
  const q = $('q').value.trim(); if (!q) return $('q').focus();
  const run = ++S.run, alive = () => run === S.run;
  if (!deeper) {
    Object.assign(S, { q, items: new Map(), next: {}, state: {}, lastFirst: {}, depth: 1 });
    const { seen = {} } = await store.get('seen'); S.before = seen[q.toLowerCase()] ? new Set(seen[q.toLowerCase()]) : null;
  } else S.depth++;
  S.busy = true; S.on.forEach(s => S.state[s] = { busy: true }); paint();
  const tabs = [], port = chrome.runtime.connect({ name: 'reading' }), track = id => { tabs.push(id); try { port.postMessage({ tabs }); } catch {} };
  let win = null;
  try { const w = await chrome.windows.create({ url: 'about:blank', state: 'minimized' }); win = w.id; track(w.tabs[0].id); } catch { /* fall back to background tabs here */ }
  await Promise.all(S.on.map(s => digSite(s, win, alive, track)));
  tabs.forEach(id => chrome.tabs.remove(id).catch(() => {})); port.disconnect();
  if (!alive()) return;
  S.busy = false; paint();
  const { seen = {} } = await store.get('seen'), k = q.toLowerCase(), old = seen[k] || [];
  delete seen[k]; seen[k] = [...new Set([...S.items.keys(), ...old])].slice(0, 1500);
  store.set({ seen: Object.fromEntries(Object.entries(seen).slice(-30)) });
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
    for (const k of S.on) { const st = S.state[k] || {}; if (st.wall || st.slow) n.append(' ', el('a', { href: st.wall || st.slow, target: '_blank', textContent: st.wall ? `${SITES[k].name} wants to check you're human` : `${SITES[k].name} didn't load` }), st.wall ? '. Open it, finish the check, then dig again.' : '. Open it to see why, or dig again.'); }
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
const mem = await store.get(['on', 'hidden', 'saved', 'ship', 'f']);
if (mem.on) S.on = mem.on; S.hidden = new Set(mem.hidden || []); S.saved = mem.saved || []; Object.assign(S.ship, mem.ship); if (mem.f) setF(mem.f);
for (const k of Object.keys(DEFAULT_SHIP)) { $('ship-' + k).value = S.ship[k]; $('ship-' + k).oninput = e => { S.ship[k] = +e.target.value || 0; store.set({ ship: S.ship }); paint(); }; }
FIELDS.forEach(k => $(k).addEventListener('input', () => { store.set({ f: getF() }); paint(); }));
$('form').onsubmit = e => { e.preventDefault(); dig(); };
$('more').onclick = () => dig(true);
$('save').onclick = () => { const q = $('q').value.trim(); if (!q) return $('q').focus(); S.saved = [{ q, f: getF() }, ...S.saved.filter(s => s.q.toLowerCase() !== q.toLowerCase())].slice(0, 20); store.set({ saved: S.saved }); paintSaved(); };
paintSaved(); paint();
const { reopenQ } = await store.get('reopenQ'); if (reopenQ) { $('q').value = reopenQ; store.remove('reopenQ'); }
// "Idle" means no search running, no results on screen being looked at, and nothing being typed.
let touched = 0; ['pointerdown', 'keydown', 'wheel'].forEach(e => addEventListener(e, () => { touched = Date.now(); }, { passive: true }));
startUpdates({ bar: $('bar'), foot: $('foot'), idle: () => !S.busy && (!S.items.size || document.hidden || Date.now() - touched > 180000) });
