// Keeps this folder up to date from GitHub.
// Every file is downloaded and checked against latest.json before anything is written; manifest.json goes last,
// so an interrupted update leaves the old version number in place and is simply tried again.
const BASE = 'https://raw.githubusercontent.com/flapjack2786-design/the-bins/main/';
const NAME = 'The Bins', SAFE = /^(?:(?:fonts|icons)\/)?[a-z0-9][a-z0-9.-]*\.(?:js|css|html|json|png|woff2)$/i;
const mine = chrome.runtime.getManifest().version;
export const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

const db = () => new Promise((ok, no) => { const r = indexedDB.open('bins', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const kv = async (mode, fn) => { const d = await db(); try { return await new Promise((ok, no) => { const q = fn(d.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); } finally { d.close(); } };
let folder = null;

const put = async (dir, path, data) => {
  const bits = path.split('/'), name = bits.pop(); let d = dir;
  for (const b of bits) d = await d.getDirectoryHandle(b, { create: true });
  const w = await (await d.getFileHandle(name, { create: true })).createWritable();
  await w.write(data); await w.close();
};
const isOurs = async d => { try { return JSON.parse(await (await (await d.getFileHandle('manifest.json')).getFile()).text()).name === NAME; } catch { return false; } };
// Proves the picked folder is the one Chrome is running, not another copy.
async function isRunning(d) {
  const mark = crypto.randomUUID();
  await put(d, 'link-check.json', JSON.stringify(mark));
  try { return await (await fetch(chrome.runtime.getURL('link-check.json'), { cache: 'no-store' })).json() === mark; }
  catch { return false; } finally { await d.removeEntry('link-check.json').catch(() => {}); }
}

async function latest() {
  const r = await fetch(`${BASE}latest.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw Error('GitHub answered ' + r.status);
  return r.json();
}
async function install(info) {
  const got = await Promise.all(Object.entries(info.files).map(async ([path, want]) => {
    if (!SAFE.test(path)) throw Error('unexpected file ' + path);
    const r = await fetch(`${BASE}${path}?v=${info.version}`, { cache: 'no-store' });
    if (!r.ok) throw Error(`${path}: ${r.status}`);
    const buf = await r.arrayBuffer();
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (sum !== want) throw Error(path + " doesn't match yet");
    return [path, buf];
  }));
  if (!got.some(([p]) => p === 'manifest.json')) throw Error('no manifest');
  got.sort(([a], [b]) => (a === 'manifest.json') - (b === 'manifest.json'));
  for (const [p, buf] of got) await put(folder, p, buf);
}

export async function startUpdates({ bar, foot, idle }) {
  let info = null, working = false, msg = '';
  const show = (text, label, act) => {
    bar.hidden = !text; bar.replaceChildren();
    if (!text) return;
    bar.append(text);
    if (label) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = act; bar.append(b); }
  };
  const footer = () => { foot.replaceChildren(`Version ${mine}. ${msg} `); const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Check for updates'; b.onclick = () => tick(true); foot.append(b); };
  const allowed = async () => folder && (await folder.queryPermission({ mode: 'readwrite' })) === 'granted';

  async function link() {
    let d;
    try { d = await window.showDirectoryPicker({ id: 'the-bins', mode: 'readwrite' }); } catch (e) { if (e.name !== 'AbortError') show(`Chrome wouldn't open that folder: ${e.message}`, 'Try again', link); return; }
    if (!await isOurs(d)) { try { d = await d.getDirectoryHandle('the-bins'); } catch { /* keep d */ } }
    if (!await isOurs(d)) return show("That isn't The Bins folder. Pick the one with manifest.json in it.", 'Pick again', link);
    if (!await isRunning(d)) return show("That's a different copy of The Bins. Pick the folder you loaded into Chrome.", 'Pick again', link);
    folder = d; await kv('readwrite', s => s.put(d, 'folder')).catch(e => console.info('folder not remembered', e.name));
    tick(true);
  }
  async function allow() { if (await folder.requestPermission({ mode: 'readwrite' }) === 'granted') tick(true); }

  async function tick(byHand) {
    if (working) return; working = true;
    try {
      if (byHand) { msg = 'Checking.'; footer(); }
      try { info = await latest(); msg = newer(info.version, mine) ? `Version ${info.version} is out.` : 'Newest version.'; }
      catch { info = null; msg = "Couldn't reach GitHub, trying again soon."; }
      footer();
      const wait = info && newer(info.version, mine);
      if (!folder) return show(wait ? `Version ${info.version} is out. Pick The Bins folder once and updates install themselves.` : 'Turn on auto-updates: pick The Bins folder once and new versions install themselves.', 'Pick folder', link);
      if (!await allowed()) return show(wait ? `Version ${info.version} is ready. Choose "Allow on every visit" so Chrome stops asking.` : 'Chrome needs your OK to keep updating. Choose "Allow on every visit" so it stops asking.', 'Allow', allow);
      show('');
      if (!wait || !idle()) return;
      msg = `Installing ${info.version}.`; footer();
      await install(info);
      while (!idle()) await new Promise(r => setTimeout(r, 1000));
      await chrome.storage.local.set({ reopen: info.version, reopenQ: document.getElementById('q').value });
      chrome.runtime.reload();
    } catch (e) { console.info('update postponed:', e.message); msg = "The update didn't finish, trying again soon."; footer(); }
    finally { working = false; }
  }
  folder = await kv('readonly', s => s.get('folder')).catch(() => null) || null;
  const { updated } = await chrome.storage.local.get('updated');
  await tick(); if (updated === mine) { msg = 'Just updated.'; footer(); chrome.storage.local.remove('updated'); }
  setInterval(tick, 5 * 60 * 1000);
}
