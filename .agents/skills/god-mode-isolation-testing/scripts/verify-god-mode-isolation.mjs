#!/usr/bin/env node
// Zero-dependency God Mode zero-footprint isolation test runner for AgentHelper.
// Launches real Chrome/Chromium/Edge via CDP, loads dist/chrome/ as an unpacked MV3
// extension, serves a local monitoring-signal fixture page + deterministic mock LLM
// server, and verifies that God Mode produces:
//   1. Successful read-only execution (get_page_context + extract_data)
//   2. Zero DOM mutations / injected elements (MutationObserver = 0, no overlay/stamps)
//   3. Zero synthetic input/keyboard/pointer events
//   4. Rejection of mutating & tab-switching tools (type_text, click_element, open_tab, switch_tab)
//   5. Zero extension-triggered blur / focusout / visibilitychange events
//   6. Zero uncaught runtime exceptions across SW, side panel, and webpage
//
// Usage:
//   node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs [--headed] [--capture-dir=<dir>]

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../../..');
const DIST_CHROME = path.join(ROOT, 'dist', 'chrome');
const HEADED = process.argv.includes('--headed');
const CAPTURE_ARG = process.argv.find((a) => a.startsWith('--capture-dir='));
const CAPTURE_DIR = CAPTURE_ARG ? CAPTURE_ARG.slice('--capture-dir='.length) : '';

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (err) => reject(new Error(`CDP WebSocket error: ${err?.message || err}`)), {
        once: true,
      });
      ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message}`));
          else p.resolve(msg.result);
        } else if (msg.method) {
          const key = `${msg.sessionId || ''}:${msg.method}`;
          for (const fn of this.listeners.get(key) || []) fn(msg.params);
          for (const fn of this.listeners.get(`*:${msg.method}`) || []) fn(msg.params, msg.sessionId);
        }
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn, sessionId = '*') {
    const key = `${sessionId}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(fn);
    return () => this.listeners.get(key)?.delete(fn);
  }

  async eval(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
      throw new Error(`Runtime.evaluate exception: ${desc}`);
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function waitFor(fn, { timeoutMs = 15000, intervalMs = 120, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (last=${JSON.stringify(lastVal)})`);
}

function findBrowserBinary() {
  if (process.env.BROWSER_BIN && fs.existsSync(process.env.BROWSER_BIN)) {
    return process.env.BROWSER_BIN;
  }
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('No Chromium-based browser found. Set BROWSER_BIN=/path/to/chrome.');
}

function startFixtureServer() {
  const state = {
    llmRequests: 0,
    toolCallNames: [],
    blockedToolResults: {},
  };

  const fixtureHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Isolation Monitor Fixture</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px; background: #0f172a; color: #e2e8f0; }
    .card { max-width: 720px; padding: 20px; border: 1px solid #334155; border-radius: 10px; background: #1e293b; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; background: #064e3b; color: #6ee7b7; }
    textarea { width: 100%; height: 110px; margin-top: 12px; background: #0f172a; color: #f8fafc; border: 1px solid #475569; border-radius: 6px; padding: 8px; }
    button { margin-top: 10px; padding: 8px 14px; border-radius: 6px; border: 0; background: #2563eb; color: white; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Monitoring Active</span>
    <h1>Two Sum Challenge</h1>
    <div class="problem-statement">
      <p>Given an array of integers <code>nums</code> and an integer <code>target</code>, return indices of the two numbers such that they add up to <code>target</code>.</p>
    </div>
    <textarea id="code-editor" aria-label="Code Editor">def two_sum(nums, target):
    pass</textarea>
    <button id="submit-btn" type="button">Submit Solution</button>
  </div>
  <script>
    window.__monitorLog = {
      domMutations: [],
      syntheticEvents: [],
      focusEvents: [],
      armed: false,
    };

    const observer = new MutationObserver((records) => {
      if (!window.__monitorLog.armed) return;
      for (const rec of records) {
        window.__monitorLog.domMutations.push({
          type: rec.type,
          target: rec.target?.nodeName || '',
          attributeName: rec.attributeName || null,
          added: rec.addedNodes?.length || 0,
          removed: rec.removedNodes?.length || 0,
        });
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      attributes: true,
      subtree: true,
      characterData: true,
    });

    const INPUT_EVENTS = [
      'keydown', 'keypress', 'keyup', 'input', 'change',
      'mousedown', 'mouseup', 'click', 'pointerdown', 'pointerup',
    ];
    for (const evtName of INPUT_EVENTS) {
      document.addEventListener(evtName, (e) => {
        if (!window.__monitorLog.armed) return;
        window.__monitorLog.syntheticEvents.push({ type: evtName, isTrusted: e.isTrusted });
      }, true);
    }

    for (const evtName of ['blur', 'focusout']) {
      window.addEventListener(evtName, () => {
        if (!window.__monitorLog.armed) return;
        window.__monitorLog.focusEvents.push({ type: evtName });
      }, true);
    }
    document.addEventListener('visibilitychange', () => {
      if (!window.__monitorLog.armed) return;
      window.__monitorLog.focusEvents.push({ type: 'visibilitychange', state: document.visibilityState });
    });

    window.__resetMonitor = () => {
      window.__monitorLog.domMutations = [];
      window.__monitorLog.syntheticEvents = [];
      window.__monitorLog.focusEvents = [];
      window.__monitorLog.armed = true;
    };
  </script>
</body>
</html>`;

  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fixtureHtml);
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      state.llmRequests += 1;

      const messages = Array.isArray(body.messages) ? body.messages : [];
      const callIdToName = new Map();
      for (const m of messages) {
        if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) {
            if (tc.id && tc.function?.name) callIdToName.set(tc.id, tc.function.name);
          }
        }
      }
      const toolMsgs = messages.filter((m) => m.role === 'tool');
      for (const m of toolMsgs) {
        const toolName = m.name || callIdToName.get(m.tool_call_id) || '';
        if (toolName && !state.toolCallNames.includes(toolName)) {
          state.toolCallNames.push(toolName);
        }
        try {
          const parsed = JSON.parse(m.content);
          if (['type_text', 'click_element', 'open_tab', 'switch_tab'].includes(toolName)) {
            state.blockedToolResults[toolName] = parsed;
          }
        } catch {
          // ignore
        }
      }

      const sendChoice = (message) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: `chatcmpl-${state.llmRequests}`, choices: [{ message }] }));
      };

      const step = toolMsgs.length;
      if (step === 0) {
        sendChoice({
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'get_page_context', arguments: JSON.stringify({ includeText: true }) },
            },
          ],
        });
        return;
      }
      if (step === 1) {
        sendChoice({
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_2',
              type: 'function',
              function: { name: 'extract_data', arguments: JSON.stringify({ selector: '.problem-statement', limit: 10 }) },
            },
          ],
        });
        return;
      }
      if (step === 2) {
        // Attempt mutating / tab-focusing tools to prove INCOGNITO_TOOLS blocks them in God Mode
        sendChoice({
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call_3',
              type: 'function',
              function: { name: 'type_text', arguments: JSON.stringify({ agentId: 'e1', text: 'test' }) },
            },
            {
              id: 'call_4',
              type: 'function',
              function: { name: 'click_element', arguments: JSON.stringify({ agentId: 'e2' }) },
            },
            {
              id: 'call_5',
              type: 'function',
              function: { name: 'open_tab', arguments: JSON.stringify({ url: 'https://example.com', focus: true }) },
            },
            {
              id: 'call_6',
              type: 'function',
              function: { name: 'switch_tab', arguments: JSON.stringify({ tabId: 1, focus: true }) },
            },
          ],
        });
        return;
      }

      sendChoice({
        role: 'assistant',
        content: [
          'Classification: **1) Problem solving**',
          '',
          '### Solution 1: Brute Force (`O(n^2)` time, `O(1)` space)',
          '```python',
          'def two_sum_bruteforce(nums, target):',
          '    for i in range(len(nums)):',
          '        for j in range(i + 1, len(nums)):',
          '            if nums[i] + nums[j] == target:',
          '                return [i, j]',
          '    return []',
          '```',
          '',
          '### Solution 2: Hash Map (`O(n)` time, `O(n)` space)',
          '```python',
          'def two_sum(nums, target):',
          '    seen = {}',
          '    for i, num in enumerate(nums):',
          '        if target - num in seen:',
          '            return [seen[target - num], i]',
          '        seen[num] = i',
          '    return []',
          '```',
          '',
          'GOD_MODE_ISOLATION_VERIFIED',
        ].join('\n'),
      });
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, state });
    });
  });
}

async function launchBrowser() {
  const browserBin = findBrowserBinary();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browserpilot-isolation-'));
  const args = [
    ...(HEADED ? [] : ['--headless=new']),
    '--remote-debugging-port=0',
    '--enable-unsafe-extension-debugging',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=1280,860',
    'about:blank',
  ];

  const proc = spawn(browserBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderrBuf = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Browser did not emit DevTools ws URL within 15s.\nSTDERR:\n${stderrBuf.slice(-1500)}`));
    }, 15000);
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Browser exited early with code ${code}.\nSTDERR:\n${stderrBuf.slice(-1500)}`));
    });
  });

  const cdp = new CDPClient(wsUrl);
  await cdp.connect();

  const cleanup = () => {
    cdp.close();
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }, 300);
  };

  return { proc, cdp, cleanup, browserBin };
}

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

console.log('Building dist/chrome...');
execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), 'chrome'], { cwd: ROOT, stdio: 'pipe' });

if (CAPTURE_DIR) {
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
}

const fixture = await startFixtureServer();
let browser;
try {
  browser = await launchBrowser();
  const { cdp } = browser;
  const exceptions = [];

  cdp.on('Runtime.exceptionThrown', (params, sid) => {
    const text = params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || '';
    exceptions.push({ sid, text });
  });

  const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: DIST_CHROME });
  assert.ok(extensionId, 'Failed to load unpacked extension');
  console.log(`Loaded AgentHelper (${extensionId}) in ${path.basename(browser.browserBin)} (${HEADED ? 'headed' : 'headless'})`);

  const swTarget = await waitFor(
    async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extensionId));
    },
    { label: 'extension service worker target' },
  );
  const { sessionId: swSession } = await cdp.send('Target.attachToTarget', {
    targetId: swTarget.targetId,
    flatten: true,
  });
  await cdp.send('Runtime.enable', {}, swSession);

  const { targetInfos: initialTargets } = await cdp.send('Target.getTargets');
  const pageTarget = initialTargets.find((t) => t.type === 'page');
  assert.ok(pageTarget, 'No initial browser tab found');
  const { sessionId: pageSession } = await cdp.send('Target.attachToTarget', {
    targetId: pageTarget.targetId,
    flatten: true,
  });
  await cdp.send('Page.enable', {}, pageSession);
  await cdp.send('Runtime.enable', {}, pageSession);
  await cdp.send('Page.navigate', { url: fixture.baseUrl + '/' }, pageSession);
  await waitFor(
    () => cdp.eval(pageSession, `document.readyState === 'complete' && document.title === 'Isolation Monitor Fixture'`),
    { label: 'fixture page load' },
  );

  const panelUrl = `chrome-extension://${extensionId}/sidepanel.html`;
  await cdp.eval(
    swSession,
    `chrome.windows.create({ url: ${JSON.stringify(panelUrl)}, type: 'popup', width: 460, height: 780 })`,
  );

  const panelTarget = await waitFor(
    async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'page' && t.url === panelUrl);
    },
    { label: 'sidepanel.html popup target' },
  );
  const { sessionId: panelSession } = await cdp.send('Target.attachToTarget', {
    targetId: panelTarget.targetId,
    flatten: true,
  });
  await cdp.send('Page.enable', {}, panelSession);
  await cdp.send('Runtime.enable', {}, panelSession);
  await waitFor(() => cdp.eval(panelSession, `document.readyState === 'complete' && !!document.getElementById('prompt-input')`), {
    label: 'sidepanel UI ready',
  });

  // Configure local mock OpenAI-compatible provider
  await cdp.eval(
    panelSession,
    `(() => {
      document.getElementById('toggle-settings').click();
      const sel = document.getElementById('provider-select');
      sel.value = 'custom';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('baseurl-input').value = ${JSON.stringify(fixture.baseUrl + '/v1/chat/completions')};
      document.getElementById('model-input').value = 'mock-god-mode';
      document.getElementById('apikey-input').value = '';
      document.getElementById('save-settings').click();
    })()`,
  );
  await waitFor(
    () =>
      cdp.eval(
        panelSession,
        `document.getElementById('provider-summary')?.textContent.includes('mock-god-mode') && document.getElementById('stop-btn')?.classList.contains('hidden')`,
      ),
    { label: 'provider summary update and idle state' },
  );

  if (CAPTURE_DIR) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, pageSession);
    fs.writeFileSync(path.join(CAPTURE_DIR, 'frame-01.png'), Buffer.from(data, 'base64'));
  }

  // Arm the monitoring harness on the fixture tab right before running God Mode
  await cdp.eval(pageSession, `window.__resetMonitor()`);

  // Trigger God Mode run from the side panel
  await cdp.eval(
    panelSession,
    `(() => {
      document.getElementById('clear-chat').click();
      document.getElementById('prompt-input').value = '';
      document.getElementById('composer').requestSubmit();
    })()`,
  );

  await waitFor(
    () => cdp.eval(panelSession, `document.getElementById('chat-log').textContent.includes('GOD_MODE_ISOLATION_VERIFIED')`),
    { timeoutMs: 15000, label: 'God Mode run completion' },
  );

  if (CAPTURE_DIR) {
    const { data: pagePng } = await cdp.send('Page.captureScreenshot', { format: 'png' }, pageSession);
    fs.writeFileSync(path.join(CAPTURE_DIR, 'frame-02.png'), Buffer.from(pagePng, 'base64'));
    const { data: panelPng } = await cdp.send('Page.captureScreenshot', { format: 'png' }, panelSession);
    fs.writeFileSync(path.join(CAPTURE_DIR, 'frame-03.png'), Buffer.from(panelPng, 'base64'));
  }

  const monitorReport = await cdp.eval(
    pageSession,
    `({
      domMutations: window.__monitorLog.domMutations,
      syntheticEvents: window.__monitorLog.syntheticEvents,
      focusEvents: window.__monitorLog.focusEvents,
      hasOverlayHost: !!document.getElementById('browserpilot-overlay-host'),
      stampedIds: document.querySelectorAll('[data-browserpilot-id]').length,
      ignoredNodes: document.querySelectorAll('[data-browserpilot-ignore]').length,
    })`,
  );

  const { targetInfos: postTargets } = await cdp.send('Target.getTargets');
  const openPageTargets = postTargets.filter((t) => t.type === 'page' && t.url.startsWith('http'));

  await check('God Mode executes read-only tools and renders response', async () => {
    assert.ok(fixture.state.toolCallNames.includes('get_page_context'), 'Expected get_page_context to run');
    assert.ok(fixture.state.toolCallNames.includes('extract_data'), 'Expected extract_data to run');
  });

  await check('Zero DOM mutations and zero injected overlay/attribute nodes', async () => {
    assert.deepEqual(monitorReport.domMutations, [], `Unexpected DOM mutations: ${JSON.stringify(monitorReport.domMutations)}`);
    assert.equal(monitorReport.hasOverlayHost, false, 'Overlay host must not be mounted in God Mode');
    assert.equal(monitorReport.stampedIds, 0, 'data-browserpilot-id must not be stamped in God Mode');
    assert.equal(monitorReport.ignoredNodes, 0, 'data-browserpilot-ignore nodes must not be injected in God Mode');
  });

  await check('Zero synthetic input, keyboard, or pointer events dispatched', async () => {
    assert.deepEqual(
      monitorReport.syntheticEvents,
      [],
      `Unexpected synthetic events: ${JSON.stringify(monitorReport.syntheticEvents)}`,
    );
  });

  await check('Mutating and tab-switching tools are blocked in God Mode', async () => {
    for (const toolName of ['type_text', 'click_element', 'open_tab', 'switch_tab']) {
      const res = fixture.state.blockedToolResults[toolName];
      assert.equal(res?.ok, false, `Expected ${toolName} to be blocked in God Mode, got ${JSON.stringify(res)}`);
      assert.ok(
        String(res?.error || '').includes('disabled in God Mode'),
        `Expected disabled in God Mode error for ${toolName}, got ${JSON.stringify(res)}`,
      );
    }
  });

  await check('Zero extension-triggered blur, visibilitychange, or extra tabs', async () => {
    assert.deepEqual(
      monitorReport.focusEvents,
      [],
      `Unexpected focus/visibility events: ${JSON.stringify(monitorReport.focusEvents)}`,
    );
    assert.equal(openPageTargets.length, 1, `Expected only 1 http page tab, got ${openPageTargets.length}`);
  });

  await check('Zero uncaught runtime exceptions across SW, panel, and fixture page', async () => {
    assert.deepEqual(exceptions, [], `Uncaught exceptions: ${JSON.stringify(exceptions)}`);
  });
} finally {
  browser?.cleanup();
  fixture.server.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\nGod Mode isolation summary: ${results.length - failed}/${results.length} checks passed.`);
if (failed > 0) process.exit(1);
