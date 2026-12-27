// Opens the app, and cleans up the reading window if the app is closed mid-search.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('app.html');
  const { appTab } = await chrome.storage.session.get('appTab');
  if (appTab) {
    try {
      const t = await chrome.tabs.get(appTab.id);
      const live = await chrome.runtime.getContexts({ contextTypes: ['TAB'], tabIds: [t.id] });
      if (live.length) {
        await chrome.tabs.update(t.id, { active: true });
        await chrome.windows.update(t.windowId, { focused: true });
        return;
      }
    } catch { /* that tab is gone */ }
  }
  const t = await chrome.tabs.create({ url });
  await chrome.storage.session.set({ appTab: { id: t.id } });
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'reading') return;
  let tabs = [];
  port.onMessage.addListener(m => { tabs = m.tabs || []; });
  port.onDisconnect.addListener(() => tabs.forEach(id => chrome.tabs.remove(id).catch(() => {})));
});

// After a self-update, bring the app back.
chrome.runtime.onInstalled.addListener(async () => {
  const { reopen } = await chrome.storage.local.get('reopen');
  if (!reopen) return;
  await chrome.storage.local.remove('reopen');
  await chrome.storage.local.set({ updated: chrome.runtime.getManifest().version });
  const t = await chrome.tabs.create({ url: chrome.runtime.getURL('app.html') });
  await chrome.storage.session.set({ appTab: { id: t.id } });
});
