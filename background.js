// BrowserPilot Background Service Worker (Manifest V3)

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.error('SidePanel behavior error:', err));
  }
});

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'BROWSERPILOT_PING' });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'BROWSERPILOT_SET_OPERATING') {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab || !tab.id) {
          sendResponse({ ok: false });
          return;
        }
        await ensureContentScript(tab.id);
        await chrome.tabs.sendMessage(tab.id, {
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
          await chrome.tabs.update(tab.id, { url: targetUrl });
          await new Promise((resolve) => setTimeout(resolve, 1200));
          sendResponse({ ok: true, navigatedTo: targetUrl });
          return;
        }

        await ensureContentScript(tab.id);
        const result = await chrome.tabs.sendMessage(tab.id, {
          type: 'BROWSERPILOT_DOM_ACTION',
          toolName: message.toolName,
          args: message.args || {},
        });
        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err && err.message ? err.message : 'Unable to access active tab (chrome:// pages are restricted).',
        });
      }
    })();
    return true;
  }
});
