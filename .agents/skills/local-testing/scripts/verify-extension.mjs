#!/usr/bin/env node
// Zero-dependency local verification suite for BrowserPilot.
// Runs syntax checks, cross-browser build & path-traversal safety checks,
// dist/ manifest & icon integrity checks, cross-file contract checks, and
// Node VM behavioral smoke tests for background.js and content.js.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../..');

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.error(`FAIL  ${name}\n      ${err?.stack || err}`);
  }
}

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 24 && buf.subarray(0, 8).equals(sig), `Invalid PNG signature: ${filePath}`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `Missing IHDR chunk: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

// 1. Syntax checks
await check('JS syntax checks (node --check)', () => {
  for (const file of ['background.js', 'content.js', 'sidepanel.js', 'scripts/build.mjs']) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
  }
});

// 2. Cross-browser build & target safety
await check('Cross-browser build (node scripts/build.mjs)', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs')], { cwd: ROOT, stdio: 'pipe' });
});

await check('Build script rejects traversal/unknown targets with no side effects', () => {
  const sentinel = path.join(ROOT, 'dist', '..', '.verify-sentinel');
  let failed = false;
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), '../.verify-sentinel'], {
      cwd: ROOT,
      stdio: 'pipe',
    });
  } catch (err) {
    failed = err.status !== 0;
  }
  assert.ok(failed, 'Expected invalid build target to exit with non-zero code');
  assert.ok(!fs.existsSync(sentinel), 'Invalid target created filesystem side effects');
});

// 3. Dist bundle & manifest/icon integrity
await check('dist/{chrome,firefox,safari} manifests, icons, and file sync', () => {
  const syncedFiles = ['background.js', 'content.js', 'sidepanel.html', 'sidepanel.css', 'sidepanel.js'];
  for (const target of ['chrome', 'firefox', 'safari']) {
    const dir = path.join(ROOT, 'dist', target);
    const manifestPath = path.join(dir, 'manifest.json');
    assert.ok(fs.existsSync(manifestPath), `Missing ${manifestPath}`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.manifest_version, 3, `${target}: expected MV3`);
    assert.equal(manifest.content_scripts, undefined, `${target}: static content_scripts should not be declared`);

    if (target === 'chrome') {
      assert.ok(manifest.side_panel?.default_path === 'sidepanel.html', 'chrome: missing side_panel');
      assert.equal(manifest.background?.service_worker, 'background.js', 'chrome: missing service_worker');
    } else if (target === 'firefox') {
      assert.equal(manifest.side_panel, undefined, 'firefox: should strip side_panel');
      assert.ok(!manifest.permissions?.includes('sidePanel'), 'firefox: should strip sidePanel permission');
      assert.equal(manifest.sidebar_action?.default_panel, 'sidepanel.html', 'firefox: missing sidebar_action');
      assert.deepEqual(manifest.background?.scripts, ['background.js'], 'firefox: missing background.scripts');
      assert.ok(manifest.browser_specific_settings?.gecko?.id, 'firefox: missing gecko id');
    } else if (target === 'safari') {
      assert.equal(manifest.side_panel, undefined, 'safari: should strip side_panel');
      assert.deepEqual(manifest.background?.scripts, ['background.js'], 'safari: missing background.scripts');
      assert.equal(manifest.background?.persistent, false, 'safari: background.persistent must be false');
    }

    // Verify icons exist and match declared sizes
    assert.ok(manifest.icons && Object.keys(manifest.icons).length > 0, `${target}: missing icons`);
    for (const [sizeStr, relIcon] of Object.entries(manifest.icons)) {
      const iconPath = path.join(dir, relIcon);
      assert.ok(fs.existsSync(iconPath), `${target}: missing icon ${relIcon}`);
      const { width, height } = readPngDimensions(iconPath);
      const expected = Number(sizeStr);
      assert.equal(width, expected, `${target}: ${relIcon} width mismatch`);
      assert.equal(height, expected, `${target}: ${relIcon} height mismatch`);
    }

    // Byte-for-byte sync with repo root
    for (const file of syncedFiles) {
      const src = fs.readFileSync(path.join(ROOT, file));
      const dst = fs.readFileSync(path.join(dir, file));
      assert.ok(src.equals(dst), `${target}: ${file} is out of sync with repo root`);
    }
  }
});

// 4. Static contract & CSP checks
await check('Cross-file tool, message, shim, and MV3 CSP contracts', () => {
  const bg = readRepoFile('background.js');
  const content = readRepoFile('content.js');
  const sidepanelJs = readRepoFile('sidepanel.js');
  const sidepanelHtml = readRepoFile('sidepanel.html');
  const readme = readRepoFile('README.md');

  // Cross-browser shim in all scripts
  for (const [label, src] of [
    ['background.js', bg],
    ['content.js', content],
    ['sidepanel.js', sidepanelJs],
  ]) {
    assert.ok(
      src.includes('globalThis.browser ?? globalThis.chrome'),
      `${label}: missing cross-browser ext shim`,
    );
  }

  // MV3 CSP: no inline scripts or inline on*= event handlers
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(sidepanelHtml), 'sidepanel.html contains an inline <script>');
  assert.ok(!/\son[a-z]+\s*=/i.test(sidepanelHtml), 'sidepanel.html contains an inline on*= event handler');

  // Every declared tool in TOOLS must be handled in background.js or content.js and documented in README.md
  const toolsBlockMatch = sidepanelJs.match(/const TOOLS = \[([\s\S]*?)\n\];/);
  assert.ok(toolsBlockMatch, 'Could not locate const TOOLS = [...] in sidepanel.js');
  const declaredTools = [...toolsBlockMatch[1].matchAll(/^\s{4}name:\s*'([^']+)'/gm)].map((m) => m[1]);
  assert.ok(declaredTools.length >= 12, `Expected >= 12 tools (including multi-tab tools), found ${declaredTools.length}`);

  for (const requiredTool of ['list_tabs', 'open_tab', 'switch_tab', 'close_tab']) {
    assert.ok(declaredTools.includes(requiredTool), `Multi-tab tool '${requiredTool}' missing from TOOLS in sidepanel.js`);
  }

  for (const tool of declaredTools) {
    const handled =
      content.includes(`case '${tool}':`) ||
      bg.includes(`toolName === '${tool}'`) ||
      bg.includes(`case '${tool}':`);
    assert.ok(handled, `Tool '${tool}' declared in sidepanel.js is not handled in background.js or content.js`);
    assert.ok(readme.includes(tool), `Tool '${tool}' is not documented in README.md`);
  }

  // Every BROWSERPILOT_* message type must appear in at least 2 files (sender + receiver)
  const msgTypes = new Set([
    ...[...bg.matchAll(/BROWSERPILOT_[A-Z_]+/g)].map((m) => m[0]),
    ...[...content.matchAll(/BROWSERPILOT_[A-Z_]+/g)].map((m) => m[0]),
    ...[...sidepanelJs.matchAll(/BROWSERPILOT_[A-Z_]+/g)].map((m) => m[0]),
  ]);
  for (const msgType of msgTypes) {
    // Legacy single-tab port message is intentionally kept in background.js for backward compatibility
    if (msgType === 'BROWSERPILOT_PIN_TAB') continue;
    const filesUsing = [bg, content, sidepanelJs].filter((s) => s.includes(msgType)).length;
    assert.ok(filesUsing >= 2, `Message type ${msgType} only appears in 1 file (possible broken contract)`);
  }
});

// 5. Behavioral VM smoke test: background.js
await check('background.js VM smoke tests (sender guard, URL validation, multi-tab tools, disconnect cleanup)', async () => {
  const bgSource = readRepoFile('background.js');
  const sentMessages = [];
  let onMessageListener = null;
  let onConnectListener = null;
  let updatedTabUrl = null;
  let tabUpdatedListener = null;
  let nextTabId = 100;

  const tabsMap = new Map([
    [42, { id: 42, url: 'https://example.com/start', title: 'Example', windowId: 1, index: 0, active: true }],
    [43, { id: 43, url: 'https://example.com/user-tab', title: 'User Tab', windowId: 1, index: 1, active: false }],
    [44, { id: 44, url: 'chrome://extensions', title: 'Extensions', windowId: 1, index: 2, active: false }],
    [45, { id: 45, url: 'https://other-window.example/', title: 'Other Window', windowId: 2, index: 0, active: true }],
  ]);

  const mockExt = {
    runtime: {
      id: 'ext-test-id',
      getURL: (p) => `chrome-extension://ext-test-id/${p}`,
      onInstalled: { addListener: () => {} },
      onMessage: {
        addListener: (fn) => {
          onMessageListener = fn;
        },
      },
      onConnect: {
        addListener: (fn) => {
          onConnectListener = fn;
        },
      },
    },
    action: { onClicked: { addListener: () => {} } },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
      get: async (id) => ({ id: id ?? 1, type: 'normal' }),
    },
    tabs: {
      onUpdated: {
        addListener: (fn) => {
          tabUpdatedListener = fn;
        },
        removeListener: () => {
          tabUpdatedListener = null;
        },
      },
      onRemoved: { addListener: () => {}, removeListener: () => {} },
      get: async (id) => {
        const tab = tabsMap.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}.`);
        return { ...tab };
      },
      query: async (q = {}) => {
        let list = [...tabsMap.values()];
        if (typeof q.windowId === 'number') list = list.filter((t) => t.windowId === q.windowId);
        if (typeof q.active === 'boolean') list = list.filter((t) => t.active === q.active);
        return list.map((t) => ({ ...t }));
      },
      create: async (props = {}) => {
        const id = nextTabId++;
        const tab = {
          id,
          url: props.url || 'about:blank',
          title: 'Opened Tab',
          status: 'complete',
          windowId: props.windowId ?? 1,
          index: props.index ?? tabsMap.size,
          active: Boolean(props.active),
        };
        tabsMap.set(id, tab);
        queueMicrotask(() => tabUpdatedListener?.(id, { status: 'complete' }));
        return { ...tab };
      },
      update: async (id, props = {}) => {
        const tab = tabsMap.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}.`);
        if (props.url) {
          tab.url = props.url;
          updatedTabUrl = props.url;
          queueMicrotask(() => tabUpdatedListener?.(id, { status: 'complete' }));
        }
        if (typeof props.active === 'boolean') tab.active = props.active;
        return { ...tab };
      },
      remove: async (id) => {
        if (!tabsMap.has(id)) throw new Error(`No tab with id: ${id}.`);
        tabsMap.delete(id);
      },
      sendMessage: async (tabId, msg) => {
        sentMessages.push({ tabId, msg });
        if (msg.type === 'BROWSERPILOT_PING') return { ok: true };
        if (msg.type === 'BROWSERPILOT_DOM_ACTION' && msg.toolName === 'click_element') {
          throw new Error('The message port closed before a response was received.');
        }
        return { ok: true };
      },
    },
    scripting: { executeScript: async () => {} },
    permissions: { contains: async () => true },
  };

  const sandbox = {
    globalThis: {},
    chrome: mockExt,
    URL,
    Promise,
    Set,
    Map,
    Array,
    Number,
    Error,
    setTimeout,
    clearTimeout,
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bgSource, sandbox, { filename: 'background.js' });
  assert.ok(onMessageListener && onConnectListener, 'Listeners did not register');

  const callMsg = (msg, sender = { id: 'ext-test-id' }) =>
    new Promise((resolve) => {
      const ret = onMessageListener(msg, sender, resolve);
      if (ret === false || ret === undefined) resolve(undefined);
    });

  // Sender guard rejects content scripts
  const denied = await callMsg(
    { type: 'BROWSERPILOT_EXEC_TOOL', tabId: 42, toolName: 'navigate_tab', args: { url: 'https://example.com' } },
    { id: 'ext-test-id', tab: { id: 99, url: 'https://untrusted.example/' } },
  );
  assert.equal(denied?.ok, false, 'Content-script sender should be rejected');

  // Disallowed scheme rejected
  const badUrl = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    toolName: 'navigate_tab',
    args: { url: 'javascript:alert(1)' },
  });
  assert.equal(badUrl?.ok, false, 'javascript: URL must be rejected');

  // Relative URL resolved against current tab origin (not https://checkout/)
  const relNav = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    toolName: 'navigate_tab',
    args: { url: '/checkout' },
  });
  assert.equal(relNav?.ok, true, 'Relative navigation should succeed');
  assert.equal(updatedTabUrl, 'https://example.com/checkout', 'Relative path must stay on current host');

  // Click triggering navigation port-close recovers cleanly
  const clickNav = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    toolName: 'click_element',
    args: { agentId: 'e1' },
  });
  assert.equal(clickNav?.ok, true, 'Navigation port-close after click_element should return ok: true');
  assert.equal(clickNav?.navigated, true, 'Expected navigated: true flag');

  // Multi-tab: list_tabs filters restricted URLs and other windows
  const baseRunContext = { rootTabId: 42, targetTabId: 42, ownedTabIds: [], allowedTabIds: [42] };
  const listed = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: baseRunContext,
    toolName: 'list_tabs',
    args: {},
  });
  assert.equal(listed?.ok, true, 'list_tabs should succeed');
  const listedIds = (listed.tabs || []).map((t) => t.tabId);
  assert.ok(listedIds.includes(42) && listedIds.includes(43), 'list_tabs should include normal web tabs in root window');
  assert.ok(!listedIds.includes(44), 'list_tabs must exclude chrome:// restricted tabs');
  assert.ok(!listedIds.includes(45), 'list_tabs must exclude tabs in other windows');

  // Multi-tab: open_tab validates URL, resolves relative path, and enforces 8-tab cap
  const badOpen = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: baseRunContext,
    toolName: 'open_tab',
    args: { url: 'javascript:alert(1)' },
  });
  assert.equal(badOpen?.ok, false, 'open_tab must reject javascript: URL');

  const opened = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: baseRunContext,
    toolName: 'open_tab',
    args: { url: '/second' },
  });
  assert.equal(opened?.ok, true, 'open_tab with relative URL should succeed');
  assert.equal(opened?.url, 'https://example.com/second', 'open_tab relative URL should resolve against target tab');

  const capOpen = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: { ...baseRunContext, ownedTabIds: [1, 2, 3, 4, 5, 6, 7, 8] },
    toolName: 'open_tab',
    args: { url: '/ninth' },
  });
  assert.equal(capOpen?.ok, false, 'open_tab must reject once 8 agent-owned tabs are already open');

  // Multi-tab: switch_tab rejects restricted tabs and other-window tabs
  const badSwitchRestricted = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: baseRunContext,
    toolName: 'switch_tab',
    args: { tabId: 44 },
  });
  assert.equal(badSwitchRestricted?.ok, false, 'switch_tab must reject restricted chrome:// tab');

  const badSwitchWindow = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: baseRunContext,
    toolName: 'switch_tab',
    args: { tabId: 45 },
  });
  assert.equal(badSwitchWindow?.ok, false, 'switch_tab must reject tab in another window');

  // Multi-tab: close_tab rejects root/user tab and allows owned tab
  const closeRoot = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 42,
    runContext: { rootTabId: 42, targetTabId: opened.tabId, ownedTabIds: [opened.tabId], allowedTabIds: [42, opened.tabId] },
    toolName: 'close_tab',
    args: { tabId: 42 },
  });
  assert.equal(closeRoot?.ok, false, 'close_tab must reject root tab');

  const closeOwned = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: opened.tabId,
    runContext: { rootTabId: 42, targetTabId: opened.tabId, ownedTabIds: [opened.tabId], allowedTabIds: [42, opened.tabId] },
    toolName: 'close_tab',
    args: { tabId: opened.tabId },
  });
  assert.equal(closeOwned?.ok, true, 'close_tab on agent-owned tab should succeed');
  assert.equal(closeOwned?.targetTabId, 42, 'close_tab on active target should suggest rootTabId');

  // Missing target tab returns tabClosed: true
  const missingTab = await callMsg({
    type: 'BROWSERPILOT_EXEC_TOOL',
    tabId: 9999,
    runContext: baseRunContext,
    toolName: 'get_page_context',
    args: {},
  });
  assert.equal(missingTab?.ok, false, 'Tool on missing tab must return ok: false');
  assert.equal(missingTab?.tabClosed, true, 'Tool on missing tab must return tabClosed: true');

  // Port disconnect clears operating overlay on ALL pinned tabs (BROWSERPILOT_PIN_TABS)
  let portMsgFn = null;
  let portDiscFn = null;
  onConnectListener({
    name: 'browserpilot-panel',
    sender: { id: 'ext-test-id' },
    onMessage: { addListener: (fn) => (portMsgFn = fn) },
    onDisconnect: { addListener: (fn) => (portDiscFn = fn) },
  });
  portMsgFn({ type: 'BROWSERPILOT_PIN_TABS', tabIds: [42, 43] });
  sentMessages.length = 0;
  portDiscFn();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(
    sentMessages.some((m) => m.tabId === 42 && m.msg.type === 'BROWSERPILOT_OPERATING_UI' && m.msg.active === false),
    'Port disconnect did not clear operating overlay on pinned tab 42',
  );
  assert.ok(
    sentMessages.some((m) => m.tabId === 43 && m.msg.type === 'BROWSERPILOT_OPERATING_UI' && m.msg.active === false),
    'Port disconnect did not clear operating overlay on pinned tab 43',
  );
});

// 6. Behavioral VM smoke test: content.js
await check('content.js VM smoke tests (PING, CAPTCHA block, password redaction)', async () => {
  const contentSource = readRepoFile('content.js');
  let onMessageListener = null;

  class FakeElement {
    constructor(tag, attrs = {}) {
      this.nodeType = 1;
      this.isConnected = true;
      this.tagName = tag.toUpperCase();
      this.attrs = { ...attrs };
      this.type = attrs.type || '';
      this.value = attrs.value || '';
      this.name = attrs.name || '';
      this.id = attrs.id || '';
      this.innerText = attrs.text || '';
      this.textContent = attrs.text || '';
      this.style = {};
      this.dataset = {};
      this.children = [];
      this.parentElement = null;
    }
    get attributes() {
      return Object.entries(this.attrs).map(([name, value]) => ({ name, value: String(value) }));
    }
    getRootNode() {
      return doc;
    }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    matches(sel) {
      if (sel.includes('data-browserpilot-ignore')) return this.attrs['data-browserpilot-ignore'] === 'true';
      if (sel.includes('input')) return this.tagName === 'INPUT';
      return false;
    }
    closest(sel) {
      return this.matches(sel) ? this : null;
    }
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    getBoundingClientRect() {
      return { width: 120, height: 32, top: 10, left: 10, right: 130, bottom: 42 };
    }
    checkVisibility() {
      return true;
    }
    remove() {}
    appendChild(child) {
      this.children.push(child);
      child.parentElement = this;
      return child;
    }
    attachShadow() {
      const root = new FakeElement('shadow-root');
      root.appendChild = (c) => {
        root.children.push(c);
        return c;
      };
      return root;
    }
    addEventListener() {}
  }

  class FakeHTMLInputElement extends FakeElement {}

  const pwInput = new FakeHTMLInputElement('input', {
    type: 'password',
    name: 'user_pass',
    value: 'super-secret-123',
  });

  const body = new FakeElement('body', { text: 'Sign in form' });
  body.appendChild(pwInput);

  const doc = {
    title: 'Login',
    body,
    documentElement: new FakeElement('html'),
    createElement: (tag) => new FakeElement(tag),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes('input')) return [pwInput];
      return [];
    },
  };

  const sandbox = {
    globalThis: {},
    window: null,
    document: doc,
    location: { href: 'https://example.com/login' },
    innerHeight: 800,
    innerWidth: 1200,
    scrollX: 0,
    scrollY: 0,
    CSS: { escape: (s) => String(s) },
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeHTMLInputElement,
    HTMLTextAreaElement: class extends FakeElement {},
    HTMLSelectElement: class extends FakeElement {},
    HTMLFormElement: class extends FakeElement {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', overflow: 'visible' }),
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    Map,
    Array,
    Object,
    RegExp,
    Number,
    String,
    Math,
    chrome: {
      runtime: {
        onMessage: {
          addListener: (fn) => {
            onMessageListener = fn;
          },
        },
        sendMessage: () => Promise.resolve(),
      },
    },
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(contentSource, sandbox, { filename: 'content.js' });
  assert.ok(onMessageListener, 'content.js did not register onMessage listener');

  const send = (msg) =>
    new Promise((resolve) => {
      const ret = onMessageListener(msg, {}, resolve);
      if (ret === false || ret === undefined) resolve(undefined);
    });

  // PING
  const ping = await send({ type: 'BROWSERPILOT_PING' });
  assert.equal(ping?.ok, true, 'PING must return { ok: true }');

  // CAPTCHA selector click blocked even if element is not found in light DOM
  const captchaBlock = await send({
    type: 'BROWSERPILOT_DOM_ACTION',
    toolName: 'click_element',
    args: { selector: '#recaptcha_checkbox' },
  });
  assert.equal(captchaBlock?.ok, false, 'CAPTCHA click must fail');
  assert.equal(captchaBlock?.humanRequired, true, 'CAPTCHA click must set humanRequired: true');

  // Password value redacted in get_page_context
  const ctx = await send({
    type: 'BROWSERPILOT_DOM_ACTION',
    toolName: 'get_page_context',
    args: { includeText: true },
  });
  assert.equal(ctx?.ok, true, 'get_page_context must succeed');
  const serialized = JSON.stringify(ctx);
  assert.ok(!serialized.includes('super-secret-123'), 'Plaintext password leaked in get_page_context!');
  assert.equal(ctx.elements?.[0]?.value, '[REDACTED]', 'Non-empty password field must be redacted');
});

// 7. Behavioral VM tests: sidepanel.js (smart DOM context pruning & token usage meter)
await check('sidepanel.js VM tests (smart DOM pruning across providers & token usage parsing/meter)', async () => {
  const sidepanelSource = readRepoFile('sidepanel.js');

  class FakeClassList {
    constructor(initial = []) {
      this._set = new Set(initial);
    }
    add(...cls) {
      for (const c of cls) this._set.add(c);
    }
    remove(...cls) {
      for (const c of cls) this._set.delete(c);
    }
    contains(c) {
      return this._set.has(c);
    }
    toggle(c, force) {
      if (force === undefined) {
        if (this._set.has(c)) this._set.delete(c);
        else this._set.add(c);
      } else if (force) {
        this._set.add(c);
      } else {
        this._set.delete(c);
      }
    }
  }

  class FakeDomEl {
    constructor(id = '') {
      this.id = id;
      this.value = '';
      this.textContent = '';
      this.innerHTML = '';
      this.title = '';
      this.disabled = false;
      this.scrollTop = 0;
      this.scrollHeight = 0;
      this.style = {};
      this.attrs = {};
      this.children = [];
      this.classList = new FakeClassList(id === 'token-usage' || id === 'hitl-banner' ? ['hidden'] : []);
    }
    addEventListener() {}
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    focus() {}
  }

  const domById = new Map();
  const getEl = (id) => {
    if (!domById.has(id)) domById.set(id, new FakeDomEl(id));
    return domById.get(id);
  };

  const sandbox = {
    globalThis: {},
    window: null,
    document: {
      getElementById: (id) => getEl(id),
      createElement: (tag) => new FakeDomEl(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    chrome: {
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {},
        },
      },
      runtime: {
        connect: () => ({
          postMessage: () => {},
          onDisconnect: { addListener: () => {} },
        }),
        onMessage: { addListener: () => {} },
        sendMessage: async () => ({ ok: true, tab: { id: 1, title: 'Test', url: 'https://example.com' } }),
      },
      tabs: {
        onActivated: { addListener: () => {} },
        onUpdated: { addListener: () => {} },
      },
    },
    URL,
    Promise,
    Set,
    Map,
    Array,
    Object,
    RegExp,
    Number,
    String,
    Math,
    JSON,
    Date,
    AbortController,
    setTimeout,
    clearTimeout,
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window.addEventListener = () => {};

  // Expose top-level helper functions for direct testing inside the VM
  const instrumented = `${sidepanelSource}\n;globalThis.__bpTestExports = {
    summarizePageContextResult,
    pruneGeminiContents,
    pruneAnthropicMessages,
    pruneOpenAIMessages,
    pruneProviderMessages,
    extractTokenUsage,
    createTokenUsageState,
    accumulateTokenUsage,
    formatTokenCount,
    formatTokenUsageSummary,
    renderTokenUsage,
  };`;
  vm.runInNewContext(instrumented, sandbox, { filename: 'sidepanel.js' });
  const api = sandbox.__bpTestExports;
  assert.ok(api && typeof api.pruneProviderMessages === 'function', 'Expected pruning helpers in sidepanel.js');
  assert.ok(typeof api.extractTokenUsage === 'function', 'Expected token usage helpers in sidepanel.js');

  const makePageCtx = (n, extra = {}) => ({
    ok: true,
    url: `https://example.com/page-${n}`,
    title: `Page ${n}`,
    elements: [
      { id: `e${n}1`, tag: 'button', text: `Btn ${n}` },
      { id: `e${n}2`, tag: 'input', name: `field_${n}` },
    ],
    textPreview: `Body text for page ${n}`.repeat(10),
    ...extra,
  });

  // Seed visible chat log to verify pruning never mutates it
  const chatLogEl = getEl('chat-log');
  chatLogEl.innerHTML = '<div class="msg">Existing chat transcript</div>';

  // --- (a) Gemini pruning ---
  const geminiContents = [
    { role: 'user', parts: [{ text: 'Inspect pages' }] },
    { role: 'model', parts: [{ functionCall: { id: 'g1', name: 'get_page_context', args: {} } }] },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            id: 'g1',
            name: 'get_page_context',
            response: {
              result: makePageCtx(1, {
                humanVerificationRequired: true,
                humanVerificationReason: 'CAPTCHA visible',
                humanVerificationType: 'recaptcha',
              }),
            },
          },
        },
      ],
    },
    { role: 'model', parts: [{ functionCall: { id: 'g_err', name: 'get_page_context', args: {} } }] },
    {
      role: 'user',
      parts: [{ functionResponse: { id: 'g_err', name: 'get_page_context', response: { result: { ok: false, error: 'Restricted tab' } } } }],
    },
    { role: 'model', parts: [{ functionCall: { id: 'g2', name: 'get_page_context', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'g2', name: 'get_page_context', response: { result: makePageCtx(2) } } }] },
    { role: 'model', parts: [{ functionCall: { id: 'g_click', name: 'click_element', args: { agentId: 'e21' } } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'g_click', name: 'click_element', response: { result: { ok: true, clicked: 'e21' } } } }] },
    { role: 'model', parts: [{ functionCall: { id: 'g3', name: 'get_page_context', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'g3', name: 'get_page_context', response: { result: makePageCtx(3) } } }] },
    { role: 'model', parts: [{ functionCall: { id: 'g4', name: 'get_page_context', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { id: 'g4', name: 'get_page_context', response: { result: makePageCtx(4) } } }] },
  ];
  const geminiSnapshotBefore = JSON.stringify(geminiContents);
  const prunedGemini = api.pruneProviderMessages('gemini', geminiContents);

  // Original array & chat log untouched
  assert.equal(JSON.stringify(geminiContents), geminiSnapshotBefore, 'Gemini pruning must not mutate original contents');
  assert.equal(chatLogEl.innerHTML, '<div class="msg">Existing chat transcript</div>', 'Pruning must not mutate visible chat log');

  // Entry 1 (oldest) compacted with humanVerification metadata preserved & id/name intact
  const g1Resp = prunedGemini[2].parts[0].functionResponse;
  assert.equal(g1Resp.id, 'g1');
  assert.equal(g1Resp.name, 'get_page_context');
  assert.equal(g1Resp.response.result.pruned, true);
  assert.equal(g1Resp.response.result.elementCount, 2);
  assert.equal(g1Resp.response.result.url, 'https://example.com/page-1');
  assert.equal(g1Resp.response.result.elements, undefined);
  assert.equal(g1Resp.response.result.textPreview, undefined);
  assert.equal(g1Resp.response.result.humanVerificationRequired, true);
  assert.equal(g1Resp.response.result.humanVerificationReason, 'CAPTCHA visible');
  assert.equal(g1Resp.response.result.humanVerificationType, 'recaptcha');

  // Error get_page_context untouched
  assert.deepEqual(prunedGemini[4].parts[0].functionResponse.response.result, { ok: false, error: 'Restricted tab' });

  // Entry 2 compacted
  const g2Resp = prunedGemini[6].parts[0].functionResponse.response.result;
  assert.equal(g2Resp.pruned, true);
  assert.equal(g2Resp.elementCount, 2);

  // Non-get_page_context tool untouched
  assert.deepEqual(prunedGemini[8].parts[0].functionResponse.response.result, { ok: true, clicked: 'e21' });

  // Latest 2 (entries 3 and 4) kept verbatim
  assert.equal(prunedGemini[10].parts[0].functionResponse.response.result.pruned, undefined);
  assert.equal(prunedGemini[10].parts[0].functionResponse.response.result.elements.length, 2);
  assert.equal(prunedGemini[12].parts[0].functionResponse.response.result.pruned, undefined);
  assert.equal(prunedGemini[12].parts[0].functionResponse.response.result.elements.length, 2);

  // --- (b) Anthropic pruning ---
  const anthropicMessages = [
    { role: 'user', content: 'Inspect pages' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: JSON.stringify(makePageCtx(1)) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_err', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_err', is_error: true, content: JSON.stringify({ ok: false, error: 'boom' }) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_ext', name: 'extract_data', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_ext', content: JSON.stringify({ ok: true, items: ['a'] }) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_2', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_2', content: JSON.stringify(makePageCtx(2)) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_3', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_3', content: JSON.stringify(makePageCtx(3)) }] },
  ];
  const anthropicSnapshotBefore = JSON.stringify(anthropicMessages);
  const prunedAnthropic = api.pruneProviderMessages('anthropic', anthropicMessages);
  assert.equal(JSON.stringify(anthropicMessages), anthropicSnapshotBefore, 'Anthropic pruning must not mutate original messages');

  const a1Block = prunedAnthropic[2].content[0];
  assert.equal(a1Block.type, 'tool_result');
  assert.equal(a1Block.tool_use_id, 'tu_1');
  const a1Parsed = JSON.parse(a1Block.content);
  assert.equal(a1Parsed.pruned, true);
  assert.equal(a1Parsed.elementCount, 2);
  assert.equal(a1Parsed.elements, undefined);

  // is_error and extract_data untouched
  assert.equal(prunedAnthropic[4].content[0].is_error, true);
  assert.deepEqual(JSON.parse(prunedAnthropic[6].content[0].content), { ok: true, items: ['a'] });

  // Latest 2 (tu_2, tu_3) kept verbatim
  assert.equal(JSON.parse(prunedAnthropic[8].content[0].content).elements.length, 2);
  assert.equal(JSON.parse(prunedAnthropic[10].content[0].content).elements.length, 2);

  // --- (c) OpenAI-compatible pruning ---
  const openaiMessages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'Inspect pages' },
    { role: 'assistant', tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc_1', content: JSON.stringify(makePageCtx(1)) },
    { role: 'assistant', tool_calls: [{ id: 'tc_2', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc_2', content: JSON.stringify(makePageCtx(2)) },
    { role: 'assistant', tool_calls: [{ id: 'tc_3', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc_3', content: JSON.stringify(makePageCtx(3)) },
  ];
  const openaiSnapshotBefore = JSON.stringify(openaiMessages);
  const prunedOpenAI = api.pruneProviderMessages('openai', openaiMessages);
  assert.equal(JSON.stringify(openaiMessages), openaiSnapshotBefore, 'OpenAI pruning must not mutate original messages');

  assert.equal(prunedOpenAI[3].tool_call_id, 'tc_1');
  const o1Parsed = JSON.parse(prunedOpenAI[3].content);
  assert.equal(o1Parsed.pruned, true);
  assert.equal(o1Parsed.elementCount, 2);
  assert.equal(o1Parsed.elements, undefined);
  assert.equal(JSON.parse(prunedOpenAI[5].content).elements.length, 2);
  assert.equal(JSON.parse(prunedOpenAI[7].content).elements.length, 2);

  // keepRecent = 1 keeps only the latest 1 verbatim
  const prunedOpenAIKeep1 = api.pruneProviderMessages('openai', openaiMessages, 1);
  assert.equal(JSON.parse(prunedOpenAIKeep1[3].content).pruned, true);
  assert.equal(JSON.parse(prunedOpenAIKeep1[5].content).pruned, true);
  assert.equal(JSON.parse(prunedOpenAIKeep1[7].content).elements.length, 2);

  // Repeated fallback tool_call_id ('call_0') across mixed OpenAI turns must not corrupt other tools or skip pruning
  const repeatedIdOpenAI = [
    { role: 'user', content: 'Mixed tools with fallback call_0' },
    { role: 'assistant', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'extract_data', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify({ ok: true, items: [{ text: 'keep-me' }] }) },
    { role: 'assistant', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify(makePageCtx(1)) },
    { role: 'assistant', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify(makePageCtx(2)) },
    { role: 'assistant', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'get_page_context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify(makePageCtx(3)) },
    { role: 'assistant', tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'click_element', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call_0', content: JSON.stringify({ ok: true, clicked: 'e31' }) },
  ];
  const prunedRepeatedOpenAI = api.pruneProviderMessages('openai', repeatedIdOpenAI);
  assert.deepEqual(
    JSON.parse(prunedRepeatedOpenAI[2].content),
    { ok: true, items: [{ text: 'keep-me' }] },
    'Repeated call_0 must not corrupt earlier extract_data result',
  );
  assert.equal(
    JSON.parse(prunedRepeatedOpenAI[4].content).pruned,
    true,
    'Older get_page_context with repeated call_0 must still be pruned even when later click_element reuses call_0',
  );
  assert.equal(JSON.parse(prunedRepeatedOpenAI[6].content).elements.length, 2);
  assert.equal(JSON.parse(prunedRepeatedOpenAI[8].content).elements.length, 2);
  assert.deepEqual(JSON.parse(prunedRepeatedOpenAI[10].content), { ok: true, clicked: 'e31' });

  // Repeated tool_use_id ('tu_0') across mixed Anthropic turns must not corrupt other tools or skip pruning
  const repeatedIdAnthropic = [
    { role: 'user', content: 'Mixed tools with repeated tu_0' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_0', name: 'extract_data', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_0', content: JSON.stringify({ ok: true, items: ['a'] }) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_0', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_0', content: JSON.stringify(makePageCtx(1)) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_0', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_0', content: JSON.stringify(makePageCtx(2)) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_0', name: 'get_page_context', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_0', content: JSON.stringify(makePageCtx(3)) }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_0', name: 'click_element', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_0', content: JSON.stringify({ ok: true, clicked: 'e31' }) }] },
  ];
  const prunedRepeatedAnthropic = api.pruneProviderMessages('anthropic', repeatedIdAnthropic);
  assert.deepEqual(JSON.parse(prunedRepeatedAnthropic[2].content[0].content), { ok: true, items: ['a'] });
  assert.equal(JSON.parse(prunedRepeatedAnthropic[4].content[0].content).pruned, true);
  assert.equal(JSON.parse(prunedRepeatedAnthropic[6].content[0].content).elements.length, 2);
  assert.equal(JSON.parse(prunedRepeatedAnthropic[8].content[0].content).elements.length, 2);
  assert.deepEqual(JSON.parse(prunedRepeatedAnthropic[10].content[0].content), { ok: true, clicked: 'e31' });

  // --- (d) Token usage parsing, accumulation & DOM rendering ---
  const geminiUsage = api.extractTokenUsage('gemini', {
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300, totalTokenCount: 1500 },
  });
  assert.deepEqual({ ...geminiUsage }, { promptTokens: 1200, completionTokens: 300, totalTokens: 1500 });

  const anthropicUsage = api.extractTokenUsage('anthropic', {
    usage: { input_tokens: 800, output_tokens: 250 },
  });
  assert.deepEqual({ ...anthropicUsage }, { promptTokens: 800, completionTokens: 250, totalTokens: 1050 });

  const openaiUsage = api.extractTokenUsage('openai', {
    usage: { prompt_tokens: 500, completion_tokens: 100, total_tokens: 600 },
  });
  assert.deepEqual({ ...openaiUsage }, { promptTokens: 500, completionTokens: 100, totalTokens: 600 });

  // Graceful null when usage is absent or malformed
  assert.equal(api.extractTokenUsage('custom', { choices: [] }), null);
  assert.equal(api.extractTokenUsage('gemini', {}), null);
  assert.equal(api.extractTokenUsage('anthropic', { usage: {} }), null);

  // Accumulation + UI rendering + reset
  const usageState = api.createTokenUsageState();
  const tokenEl = getEl('token-usage');
  api.renderTokenUsage(usageState);
  assert.equal(tokenEl.classList.contains('hidden'), true, 'Token meter should stay hidden when no usage reported');

  api.accumulateTokenUsage(usageState, geminiUsage);
  api.accumulateTokenUsage(usageState, anthropicUsage);
  api.accumulateTokenUsage(usageState, null);
  assert.equal(usageState.promptTokens, 2000);
  assert.equal(usageState.completionTokens, 550);
  assert.equal(usageState.totalTokens, 2550);
  assert.equal(usageState.requestsWithUsage, 2);

  api.renderTokenUsage(usageState);
  assert.equal(tokenEl.classList.contains('hidden'), false, 'Token meter should be visible after usage accumulation');
  assert.equal(tokenEl.getAttribute('data-prompt-tokens'), '2000');
  assert.equal(tokenEl.getAttribute('data-completion-tokens'), '550');
  assert.equal(tokenEl.getAttribute('data-total-tokens'), '2550');
  assert.ok(tokenEl.textContent.includes('2.6k') || tokenEl.textContent.includes('2.5k'), `Unexpected token summary: ${tokenEl.textContent}`);
  assert.ok(tokenEl.title.includes('2,000') && tokenEl.title.includes('550') && tokenEl.title.includes('2,550'));

  // Reset hides meter again
  api.renderTokenUsage(api.createTokenUsageState());
  assert.equal(tokenEl.classList.contains('hidden'), true, 'Token meter must hide on reset');
  assert.equal(tokenEl.textContent, '');
  assert.equal(tokenEl.getAttribute('data-total-tokens'), null);
});

const failedCount = results.filter((r) => !r.ok).length;
console.log(`\nSummary: ${results.length - failedCount}/${results.length} checks passed.`);
if (failedCount > 0) process.exit(1);
