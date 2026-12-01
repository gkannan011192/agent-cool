'use strict';

// BrowserPilot Cross-Browser Background Script (Manifest V3)

const ext = globalThis.browser ?? globalThis.chrome;

const EXTENSION_URL_RE = /^(chrome|moz|safari-web)-extension:\/\//i;
const RESTRICTED_URL_RE =
  /^(chrome|chrome-untrusted|chrome-search|edge|brave|opera|vivaldi|about|view-source|devtools|chrome-extension|moz-extension|safari-web-extension):/i;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const BARE_HOST_PORT_RE =
  /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}):\d+(?:[/?#].*)?$/i;
const BARE_HOST_RE =
  /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?:[/?#].*)?$/i;
const LOCALHOST_PREFIX_RE = /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:[/?#]|$)/i;

let lastFocusedNormalWindowId = null;
let companionOpenPromise = null;

function isExtensionPage(url) {
  return EXTENSION_URL_RE.test(url || '');
}

function isRestrictedBrowserPage(url) {
  if (!url) return true;
  return RESTRICTED_URL_RE.test(url);
}

function stripUrlParams(url) {
  return String(url || '').split('#')[0].split('?')[0];
}

function isPanelSender(sender) {
  if (!sender || sender.id !== ext.runtime.id) return false;
  if (!sender.tab) return true;
  // Safari / fallback companion popup windows load sidepanel.html inside a popup tab
  const panelUrl = stripUrlParams(ext.runtime.getURL('sidepanel.html'));
  const senderUrl = stripUrlParams(sender.url);
  const tabUrl = stripUrlParams(sender.tab.url);
  return senderUrl === panelUrl && (!tabUrl || tabUrl === panelUrl);
}

function isNavigationPortClosedError(err) {
  const msg = String(err?.message || err || '');
  return /message (?:port|channel) closed before a response was received|back\/forward cache|bfcache|Message manager disconnected|Actor 'Conduits' destroyed/i.test(
    msg
  );
}

ext.runtime.onInstalled.addListener(() => {
  if (ext.sidePanel?.setPanelBehavior) {
    ext.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.error('SidePanel behavior error:', err));
  }
});

// Track the most recently focused normal browser window for reliable multi-window tab targeting
if (ext.windows?.onFocusChanged) {
  ext.windows.onFocusChanged.addListener((windowId) => {
    const noneId = ext.windows.WINDOW_ID_NONE ?? -1;
    if (typeof windowId !== 'number' || windowId === noneId || windowId < 0) return;
    if (!ext.windows.get) return;
    Promise.resolve(ext.windows.get(windowId))
      .then((win) => {
        if (win && win.type === 'normal') {
          lastFocusedNormalWindowId = windowId;
        }
      })
      .catch(() => {});
  });
}

if (ext.windows?.onRemoved) {
  ext.windows.onRemoved.addListener((windowId) => {
    if (windowId === lastFocusedNormalWindowId) {
      lastFocusedNormalWindowId = null;
    }
  });
}

async function openOrFocusCompanionWindow() {
  const panelUrl = ext.runtime.getURL('sidepanel.html');
  const existingTabs = await ext.tabs.query({ url: panelUrl });
  const existing = existingTabs?.[0];

  if (existing) {
    if (existing.windowId != null && ext.windows?.update) {
      await ext.windows.update(existing.windowId, { focused: true });
    }
    if (existing.id != null && ext.tabs?.update) {
      await ext.tabs.update(existing.id, { active: true });
    }
    return;
  }

  if (ext.windows?.create) {
    await ext.windows.create({
      url: panelUrl,
      type: 'popup',
      width: 420,
      height: 760,
    });
  } else {
    await ext.tabs.create({ url: panelUrl });
  }
}

// Fallback toolbar click handler for Firefox (sidebarAction) and browsers without a sidebar API
if (!ext.sidePanel && ext.action?.onClicked) {
  ext.action.onClicked.addListener(() => {
    if (ext.sidebarAction?.open) {
      // Called synchronously inside the user gesture handler for Firefox
      Promise.resolve(ext.sidebarAction.open()).catch(() => {});
      return;
    }

    if (companionOpenPromise) return;
    companionOpenPromise = (async () => {
      try {
        await openOrFocusCompanionWindow();
      } catch (err) {
        console.error('Failed to open BrowserPilot companion window:', err);
      } finally {
        companionOpenPromise = null;
      }
    })();
  });
}

function pickWebTab(tabs) {
  if (!Array.isArray(tabs)) return null;
  return (
    tabs.find((t) => {
      if (!t || t.id == null) return false;
      const url = t.url || t.pendingUrl || '';
      return !isRestrictedBrowserPage(url);
    }) || null
  );
}

async function getActiveTab() {
  if (lastFocusedNormalWindowId !== null) {
    try {
      const tracked = await ext.tabs.query({
        active: true,
        windowId: lastFocusedNormalWindowId,
      });
      const candidate = pickWebTab(tracked);
      if (candidate) return candidate;
    } catch {
      lastFocusedNormalWindowId = null;
    }
  }

  const focused = await ext.tabs.query({ active: true, lastFocusedWindow: true });
  const direct = pickWebTab(focused);
  if (direct) {
    if (lastFocusedNormalWindowId === null && direct.windowId != null && ext.windows?.get) {
      try {
        const win = await ext.windows.get(direct.windowId);
        if (win?.type === 'normal') lastFocusedNormalWindowId = direct.windowId;
      } catch {
        // Ignore window lookup errors
      }
    }
    return direct;
  }

  const normal = await ext.tabs.query({ active: true, windowType: 'normal' });
  return pickWebTab(normal);
}

async function resolveTargetTab(tabId) {
  if (tabId != null) {
    if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) {
      return { tab: null, error: 'Invalid target tab ID.' };
    }
    let tab = null;
    try {
      tab = await ext.tabs.get(tabId);
    } catch {
      return { tab: null, error: 'Pinned target tab is no longer open.' };
    }
    if (!tab || tab.id == null) {
      return { tab: null, error: 'Pinned target tab is no longer open.' };
    }
    const url = tab.url || tab.pendingUrl || '';
    if (isExtensionPage(url)) {
      return { tab: null, error: 'Cannot target a browser extension page.' };
    }
    return { tab, error: null };
  }

  const tab = await getActiveTab();
  if (!tab || tab.id == null) {
    return { tab: null, error: 'No active web tab found.' };
  }
  return { tab, error: null };
}

async function ensureContentScript(tabId, tabUrl = '') {
  if (tabUrl && isRestrictedBrowserPage(tabUrl)) {
    throw new Error(
      'Unable to access restricted browser pages (such as chrome://, edge://, about:, or extension pages).'
    );
  }

  try {
    const res = await ext.tabs.sendMessage(tabId, { type: 'BROWSERPILOT_PING' });
    if (res?.ok === true) return;
  } catch {
    // Content script not yet injected; proceed below
  }

  try {
    await ext.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
  } catch (injectErr) {
    if (ext.permissions?.contains && tabUrl && /^https?:\/\//i.test(tabUrl)) {
      let hasPerm = true;
      try {
        const originPattern = new URL(tabUrl).origin + '/*';
        hasPerm = await ext.permissions.contains({ origins: [originPattern] });
      } catch {
        // Ignore permission probe errors
      }
      if (!hasPerm) {
        throw new Error(
          'Site access permission has not been granted. On Firefox, open Add-ons Manager (about:addons) → BrowserPilot → Permissions and enable "Access your data for all websites", then retry.'
        );
      }
    }
    throw injectErr;
  }
}

function resolveNavigationUrl(rawInput, currentTabUrl) {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Navigation URL must be a non-empty string.' };
  }
  const raw = rawInput.trim();
  if (!raw) {
    return { ok: false, error: 'Navigation URL cannot be empty.' };
  }
  if (/\s/.test(raw)) {
    return { ok: false, error: `Invalid navigation URL: "${raw}".` };
  }

  let parsed;
  try {
    if (
      raw.startsWith('/') ||
      raw.startsWith('./') ||
      raw.startsWith('../') ||
      raw.startsWith('?') ||
      raw.startsWith('#')
    ) {
      if (!currentTabUrl || !/^https?:\/\//i.test(currentTabUrl)) {
        return {
          ok: false,
          error: 'Cannot resolve a relative URL without an active http(s) page.',
        };
      }
      parsed = new URL(raw, currentTabUrl);
    } else if (BARE_HOST_PORT_RE.test(raw)) {
      const scheme = LOCALHOST_PREFIX_RE.test(raw) ? 'http://' : 'https://';
      parsed = new URL(scheme + raw);
    } else if (SCHEME_RE.test(raw)) {
      parsed = new URL(raw);
    } else if (BARE_HOST_RE.test(raw)) {
      const scheme = LOCALHOST_PREFIX_RE.test(raw) ? 'http://' : 'https://';
      parsed = new URL(scheme + raw);
    } else if (currentTabUrl && /^https?:\/\//i.test(currentTabUrl)) {
      parsed = new URL(raw, currentTabUrl);
    } else {
      return { ok: false, error: `Invalid navigation URL: "${raw}".` };
    }
  } catch {
    return { ok: false, error: `Invalid navigation URL: "${raw}".` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `Disallowed URL protocol "${parsed.protocol}". Only http:// and https:// URLs are allowed.`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, error: `Invalid navigation URL (missing hostname): "${raw}".` };
  }

  return { ok: true, url: parsed.href };
}

async function waitForTabLoad(tabId, timeoutMs = 10000, triggerNavigation = null) {
  let timerId = null;
  let onUpdated = null;
  let onRemoved = null;

  try {
    const loadPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };

      onUpdated = (updatedTabId, changeInfo) => {
        if (updatedTabId !== tabId) return;
        if (changeInfo.status === 'complete') {
          finish({ completed: true, removed: false, timedOut: false });
        }
      };

      onRemoved = (removedTabId) => {
        if (removedTabId !== tabId) return;
        finish({ completed: false, removed: true, timedOut: false });
      };

      ext.tabs?.onUpdated?.addListener(onUpdated);
      ext.tabs?.onRemoved?.addListener(onRemoved);

      timerId = setTimeout(() => {
        finish({ completed: false, removed: false, timedOut: true });
      }, timeoutMs);
    });

    if (typeof triggerNavigation === 'function') {
      await triggerNavigation();
    }

    return await loadPromise;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
    if (onUpdated) ext.tabs?.onUpdated?.removeListener(onUpdated);
    if (onRemoved) ext.tabs?.onRemoved?.removeListener(onRemoved);
  }
}

async function navigateAndWait(tabId, targetUrl, currentUrl, timeoutMs = 10000) {
  let isSameDocumentHash = false;
  try {
    if (currentUrl && /^https?:\/\//i.test(currentUrl)) {
      const prev = new URL(currentUrl);
      const next = new URL(targetUrl);
      isSameDocumentHash =
        prev.origin === next.origin &&
        prev.pathname === next.pathname &&
        prev.search === next.search &&
        prev.hash !== next.hash;
    }
  } catch {
    // Ignore URL comparison errors
  }

  if (isSameDocumentHash) {
    await ext.tabs.update(tabId, { url: targetUrl });
    return { completed: true, removed: false, timedOut: false };
  }

  return waitForTabLoad(tabId, timeoutMs, () => ext.tabs.update(tabId, { url: targetUrl }));
}

function clearOperatingOverlayQuietly(tabId) {
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) return;
  try {
    Promise.resolve(
      ext.tabs.sendMessage(tabId, {
        type: 'BROWSERPILOT_OPERATING_UI',
        active: false,
        actionText: '',
      })
    ).catch(() => {});
  } catch {
    // Ignore errors when tab or content script is already gone
  }
}

// Panel port lifecycle: clear the operating overlay automatically if the panel closes mid-run
if (ext.runtime?.onConnect) {
  ext.runtime.onConnect.addListener((port) => {
    if (port.name !== 'browserpilot-panel') return;
    if (port.sender && !isPanelSender(port.sender)) {
      try {
        port.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      return;
    }

    let pinnedTabId = null;

    port.onMessage.addListener((msg) => {
      if (msg?.type !== 'BROWSERPILOT_PIN_TAB') return;
      if (msg.tabId == null) {
        pinnedTabId = null;
      } else if (typeof msg.tabId === 'number' && Number.isInteger(msg.tabId) && msg.tabId >= 0) {
        pinnedTabId = msg.tabId;
      }
    });

    port.onDisconnect.addListener(() => {
      if (pinnedTabId !== null) {
        const tabToClear = pinnedTabId;
        pinnedTabId = null;
        clearOperatingOverlayQuietly(tabToClear);
      }
    });
  });
}

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  if (
    type !== 'BROWSERPILOT_GET_ACTIVE_TAB' &&
    type !== 'BROWSERPILOT_SET_OPERATING' &&
    type !== 'BROWSERPILOT_EXEC_TOOL'
  ) {
    return;
  }

  if (!isPanelSender(sender)) {
    sendResponse({ ok: false, error: 'Unauthorized message sender.' });
    return false;
  }

  if (type === 'BROWSERPILOT_GET_ACTIVE_TAB') {
    (async () => {
      try {
        const tab = await getActiveTab();
        if (!tab || tab.id == null) {
          sendResponse({ ok: false, error: 'No active web tab found.' });
          return;
        }
        sendResponse({
          ok: true,
          tab: {
            id: tab.id,
            title: tab.title || '',
            url: tab.url || tab.pendingUrl || '',
          },
        });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || 'Unable to query active browser tab.',
        });
      }
    })();
    return true;
  }

  if (type === 'BROWSERPILOT_SET_OPERATING') {
    (async () => {
      try {
        const { tab, error } = await resolveTargetTab(message.tabId);
        if (!tab) {
          sendResponse({ ok: false, error: error || 'No active web tab found.' });
          return;
        }
        const active = Boolean(message.active);
        const tabUrl = tab.url || tab.pendingUrl || '';
        if (active) {
          await ensureContentScript(tab.id, tabUrl);
        }
        await ext.tabs.sendMessage(tab.id, {
          type: 'BROWSERPILOT_OPERATING_UI',
          active,
          actionText: message.actionText || '',
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Unable to update operating overlay.' });
      }
    })();
    return true;
  }

  if (type === 'BROWSERPILOT_EXEC_TOOL') {
    (async () => {
      try {
        const { tab, error } = await resolveTargetTab(message.tabId);
        if (!tab) {
          sendResponse({ ok: false, error: error || 'No active web tab found.' });
          return;
        }

        const tabUrl = tab.url || tab.pendingUrl || '';

        if (message.toolName === 'navigate_tab') {
          const resolved = resolveNavigationUrl(message.args?.url, tabUrl);
          if (!resolved.ok) {
            sendResponse({ ok: false, error: resolved.error });
            return;
          }

          const loadOutcome = await navigateAndWait(tab.id, resolved.url, tabUrl, 10000);
          if (loadOutcome.removed) {
            sendResponse({ ok: false, error: 'Target tab was closed during navigation.' });
            return;
          }

          sendResponse({
            ok: true,
            navigatedTo: resolved.url,
            ...(loadOutcome.timedOut ? { loadTimedOut: true } : {}),
          });
          return;
        }

        await ensureContentScript(tab.id, tabUrl);

        const mayTriggerNavigation =
          message.toolName === 'click_element' ||
          (message.toolName === 'type_text' && Boolean(message.args?.pressEnter));

        let result;
        try {
          result = await ext.tabs.sendMessage(tab.id, {
            type: 'BROWSERPILOT_DOM_ACTION',
            toolName: message.toolName,
            args: message.args || {},
          });
        } catch (sendErr) {
          if (mayTriggerNavigation && isNavigationPortClosedError(sendErr)) {
            sendResponse({
              ok: true,
              navigated: true,
              message:
                'Action triggered page navigation; call get_page_context to inspect the new page.',
            });
            return;
          }
          throw sendErr;
        }

        sendResponse(result ?? { ok: false, error: 'No response from content script.' });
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
