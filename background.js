// BrowserPilot Cross-Browser Background Script (Manifest V3)

const ext = globalThis.browser ?? globalThis.chrome;
let companionWindowId = null;

ext.runtime.onInstalled.addListener(() => {
  if (ext.sidePanel?.setPanelBehavior) {
    ext.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.error('SidePanel behavior error:', err));
  }
});

// Fallback toolbar click handler for Firefox (sidebarAction) and browsers without a sidebar API
if (!ext.sidePanel && ext.action?.onClicked) {
  ext.action.onClicked.addListener(() => {
    if (ext.sidebarAction?.open) {
      // Called synchronously inside the user gesture handler for Firefox
      Promise.resolve(ext.sidebarAction.open()).catch(() => {});
      return;
    }

    (async () => {
      const panelUrl = ext.runtime.getURL('sidepanel.html');
      if (companionWindowId !== null && ext.windows?.update) {
        try {
          await ext.windows.update(companionWindowId, { focused: true });
          return;
        } catch {
          companionWindowId = null;
        }
      }
      if (ext.windows?.create) {
        const win = await ext.windows.create({
          url: panelUrl,
          type: 'popup',
          width: 420,
          height: 760,
        });
        companionWindowId = win?.id ?? null;
      } else {
        await ext.tabs.create({ url: panelUrl });
      }
    })();
  });
}

if (ext.windows?.onRemoved) {
  ext.windows.onRemoved.addListener((windowId) => {
    if (windowId === companionWindowId) companionWindowId = null;
  });
}

async function getActiveTab() {
  const isExtPage = (tab) => /^(chrome|moz|safari-web)-extension:\/\//.test(tab?.url || '');
  const focused = await ext.tabs.query({ active: true, lastFocusedWindow: true });
  const direct = focused.find((t) => !isExtPage(t));
  if (direct) return direct;

  const normal = await ext.tabs.query({ active: true, windowType: 'normal' });
  return normal.find((t) => !isExtPage(t)) || normal[0] || focused[0];
}

async function ensureContentScript(tabId) {
  try {
    await ext.tabs.sendMessage(tabId, { type: 'BROWSERPILOT_PING' });
  } catch {
    await ext.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
  }
}

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'BROWSERPILOT_SET_OPERATING') {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab || !tab.id) {
          sendResponse({ ok: false });
          return;
        }
        await ensureContentScript(tab.id);
        await ext.tabs.sendMessage(tab.id, {
          type: 'BROWSERPILOT_OPERATING_UI',
          active: Boolean(message.active),
          actionText: message.actionText || '',
        });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    })();
    return true;
  }

  if (message?.type === 'BROWSERPILOT_EXEC_TOOL') {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab || !tab.id) {
          sendResponse({ ok: false, error: 'No active browser tab found.' });
          return;
        }

        if (message.toolName === 'navigate_tab') {
          const rawUrl = String(message.args?.url || '').trim();
          const targetUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
          await ext.tabs.update(tab.id, { url: targetUrl });
          await new Promise((resolve) => setTimeout(resolve, 1200));
          sendResponse({ ok: true, navigatedTo: targetUrl });
          return;
        }

        await ensureContentScript(tab.id);
        const result = await ext.tabs.sendMessage(tab.id, {
          type: 'BROWSERPILOT_DOM_ACTION',
          toolName: message.toolName,
          args: message.args || {},
        });
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error:
            err && err.message
              ? err.message
              : 'Unable to access active tab (internal browser pages like chrome:// or about: are restricted).',
        });
      }
    })();
    return true;
  }
});
