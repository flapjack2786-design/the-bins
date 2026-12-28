'use strict';
const { app, BrowserWindow, ipcMain, session, shell, Menu, net, screen } = require('electron');
const fs = require('fs'), path = require('path'), Up = require('./lib/updates.js'), readPage = require('./lib/reader.js'), { writeSafe } = require('./lib/files.js');
const VERSION = require('./package.json').version, Boot = globalThis.__binsBoot, REPO = 'flapjack2786-design/the-bins', ENGINE = parseInt(process.versions.electron, 10);
const HOSTS = { ebay: 'www.ebay.com', vinted: 'www.vinted.com', poshmark: 'poshmark.com', depop: 'www.depop.com' };
const nap = ms => new Promise(r => setTimeout(r, ms)), home = app.getPath('userData'), file = path.join(home, 'store.json');
let win, store = {}, reading = 0, blurredAt = 0, ready = null, status = { version: VERSION, text: 'Checking for updates' };
try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
let saveT; const flush = () => { clearTimeout(saveT); saveT = null; try { fs.mkdirSync(home, { recursive: true }); writeSafe(file, JSON.stringify(store)); } catch (e) { console.error(e); } };
const save = o => { Object.assign(store, o); saveT ||= setTimeout(flush, 400); };
const send = (n, d) => { if (win && !win.isDestroyed()) win.webContents.send('ev', n, d); };
const siteOf = u => { try { const x = new URL(u); return x.protocol === 'https:' ? Object.keys(HOSTS).find(k => HOSTS[k] === x.hostname) : null; } catch { return null; } };
const webOnly = u => { try { return ['https:', 'http:'].includes(new URL(u).protocol); } catch { return false; } };

/* ---------- reading the shops, each in its own hidden window ---------- */
const shops = () => session.fromPartition('persist:shops');
const safe = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'persist:shops' };
const readers = new Map(); let run = 0;
function reader(site) {
  let w = readers.get(site); if (w && !w.isDestroyed()) return w;
  w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { ...safe, backgroundThrottling: false } });
  w.webContents.setAudioMuted(true); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); readers.set(site, w); return w;
}
function closeReaders() { for (const w of readers.values()) if (!w.isDestroyed()) w.destroy(); readers.clear(); }
async function read(site, url, id) {
  if (siteOf(url) !== site) throw new Error('Not a shop address');
  if (id !== run) return { stopped: true };
  reading++;
  try {
    const wc = reader(site).webContents, start = Date.now(); let landed = false, code = 0, failed = false, ended = 0, last = -1, r = null;
    const nav = (_, __, c) => { landed = true; code = c; };
    wc.once('did-navigate', nav);
    wc.loadURL(url).then(() => { ended = Date.now(); }, e => { if (!/ERR_ABORTED/.test(e.message)) failed = true; ended = Date.now(); });
    while (Date.now() - start < 25000) {
      await nap(250);
      if (id !== run || wc.isDestroyed()) return { stopped: true };
      if (failed && !landed) break; if (!landed) continue;
      try { r = await Promise.race([wc.executeJavaScriptInIsolatedWorld(77, [{ code: `(${readPage})(${JSON.stringify(site)})` }]), nap(4000)]); } catch { continue; }
      if (!r) continue;
      if (r.items.length && r.items.length === last) return r;
      last = r.items.length;
      if (!r.items.length && ended && Date.now() - ended > (r.wall || code >= 400 ? 3500 : 6000)) return { ...r, wall: r.wall || [401, 403, 429].includes(code), code };
    }
    if (!wc.isDestroyed()) wc.removeListener('did-navigate', nav);
    return r?.items.length ? r : { items: [], slow: true, code };
  } finally { reading--; }
}
/* A shop that wants to check you're human gets a normal window, so you can finish the check yourself. */
const visits = new Map();
function visit(site, url) {
  if (siteOf(url) !== site) return; const old = visits.get(site); if (old && !old.isDestroyed()) return old.focus();
  const w = new BrowserWindow({ width: 1100, height: 800, parent: win, title: 'The Bins', autoHideMenuBar: true, webPreferences: safe });
  w.webContents.setWindowOpenHandler(({ url: u }) => { if (webOnly(u)) shell.openExternal(u); return { action: 'deny' }; });
  visits.set(site, w); w.on('closed', () => { visits.delete(site); send('visited', site); }); w.loadURL(url).catch(() => {});
}

/* ---------- updates ---------- */
const get = async u => { const r = await net.fetch(u, { cache: 'no-store', signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('GitHub answered ' + r.status); return Buffer.from(await r.arrayBuffer()); };
let checking = false;
const say = text => { status = { version: VERSION, text, ready }; send('status', status); };
async function check() {
  if (checking || !Boot || process.env.BINS_OFFLINE) return; checking = true;
  try {
    const u = await Up.fetchUpdate({ repo: REPO, dir: Boot.dir, running: VERSION, runningDir: __dirname, engine: ENGINE, get });
    if (u.state === 'ready') { ready = u.version; say(`Version ${u.version} is ready`); }
    else say(u.state === 'engine' ? `Version ${u.version} needs a fresh install` : 'Newest version');
  } catch (e) { console.error('update:', e.message); if (!ready) say("Couldn't check for updates, trying again soon"); }
  finally { checking = false; }
}
function restart() { if (saveT) flush(); app.relaunch(); app.exit(0); }
// Swaps in only when you've been in another window for a minute and nothing is being searched.
const quiet = () => ready && !reading && !visits.size && win && !win.isFocused() && blurredAt && Date.now() - blurredAt > (+process.env.BINS_QUIET || 60000);

/* ---------- window ---------- */
const calls = {
  load: () => ({ store, status }), save: o => { if (o && typeof o === 'object') save(o); },
  begin: () => ++run, end: id => { if (id === run) closeReaders(); }, read,
  visit, check: async () => { say('Checking for updates'); await check(); }, restart: () => { if (ready) restart(); },
};
ipcMain.handle('call', (e, m, a) => { if (e.sender !== win?.webContents || !Object.hasOwn(calls, m)) throw new Error('No'); return calls[m](...a); });
function open() {
  let b = store.bounds; if (b && !screen.getAllDisplays().some(d => b.x < d.bounds.x + d.bounds.width - 80 && b.x + b.width > d.bounds.x + 80 && b.y >= d.bounds.y - 20 && b.y < d.bounds.y + d.bounds.height - 80)) b = null;
  win = new BrowserWindow({ width: 1360, height: 900, ...b, minWidth: 620, minHeight: 480, title: 'The Bins', icon: path.join(__dirname, 'assets/icon.png'), show: false, backgroundColor: '#1f55c4', webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true } });
  if (store.max) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => { save({ bounds: win.getNormalBounds(), max: win.isMaximized() }); flush(); });
  win.on('closed', () => { win = null; closeReaders(); app.quit(); });
  win.on('blur', () => { blurredAt = Date.now(); }); win.on('focus', () => { blurredAt = 0; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (webOnly(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('did-finish-load', () => Boot?.loaded());
  win.loadFile(path.join(__dirname, 'ui/index.html'));
}
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(() => {
  app.setAppUserModelId('app.thebins.desk'); Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  shops().setPermissionRequestHandler((_, __, ok) => ok(false)); shops().on('will-download', e => e.preventDefault());
  open(); setTimeout(check, 1500); setInterval(check, 5 * 60000); setInterval(() => { if (quiet()) restart(); }, 5000);
});
