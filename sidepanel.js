// BrowserPilot Side Panel Autonomous Agent Runtime

const ext = globalThis.browser ?? globalThis.chrome;

const TOOLS = [
  {
    name: 'get_page_context',
    description: 'Inspect the open browser tab URL, title, visible text, and numbered interactive elements.',
    parameters: { type: 'object', properties: { includeText: { type: 'boolean' } }, required: [] },
  },
  {
    name: 'click_element',
    description: 'Click an element by agentId (e.g. "e3") or CSS selector.',
    parameters: { type: 'object', properties: { agentId: { type: 'string' }, selector: { type: 'string' } }, required: ['agentId'] },
  },
  {
    name: 'type_text',
    description: 'Type text into an input or textarea by agentId.',
    parameters: { type: 'object', properties: { agentId: { type: 'string' }, text: { type: 'string' }, pressEnter: { type: 'boolean' } }, required: ['agentId', 'text'] },
  },
  {
    name: 'select_option',
    description: 'Select an option in a dropdown by agentId and value.',
    parameters: { type: 'object', properties: { agentId: { type: 'string' }, value: { type: 'string' } }, required: ['agentId', 'value'] },
  },
  {
    name: 'scroll_page',
    description: 'Scroll up, down, top, bottom, or to an agentId.',
    parameters: { type: 'object', properties: { direction: { type: 'string' }, agentId: { type: 'string' } }, required: [] },
  },
  {
    name: 'navigate_tab',
    description: 'Navigate the active tab to a URL.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  {
    name: 'extract_data',
    description: 'Extract text matching a CSS selector.',
    parameters: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] },
  },
];

const SYSTEM_PROMPT = 'You are BrowserPilot, an autonomous browser agent. Always call get_page_context first to inspect the active tab before clicking or typing. Never attempt to solve, click, or bypass CAPTCHAs or human verification gates; if humanVerificationRequired or humanRequired is returned, wait for the user to complete verification and re-inspect the page. Execute actions autonomously and verify state changes before replying.';

const els = {
  providerSelect: document.getElementById('provider-select'),
  modelInput: document.getElementById('model-input'),
  baseUrlField: document.getElementById('baseurl-field'),
  baseUrlInput: document.getElementById('baseurl-input'),
  keyField: document.getElementById('key-field'),
  apiKeyInput: document.getElementById('apikey-input'),
  saveSettings: document.getElementById('save-settings'),
  toggleSettings: document.getElementById('toggle-settings'),
  settingsPanel: document.getElementById('settings-panel'),
  providerSummary: document.getElementById('provider-summary'),
  activeTabTitle: document.getElementById('active-tab-title'),
  chatLog: document.getElementById('chat-log'),
  hitlBanner: document.getElementById('hitl-banner'),
  hitlReason: document.getElementById('hitl-reason'),
  hitlResumeBtn: document.getElementById('hitl-resume-btn'),
  hitlCancelBtn: document.getElementById('hitl-cancel-btn'),
  composer: document.getElementById('composer'),
  promptInput: document.getElementById('prompt-input'),
  sendBtn: document.getElementById('send-btn'),
  stopBtn: document.getElementById('stop-btn'),
  clearChat: document.getElementById('clear-chat'),
  stepStatus: document.getElementById('step-status'),
};

let abortController = null;
const config = { provider: 'gemini', model: 'gemini-4-hydrogen', baseUrl: '', apiKey: '' };

const DEFAULTS = {
  gemini: { model: 'gemini-4-hydrogen', baseUrl: '', needsUrl: false, needsKey: true },
  openai: { model: 'gpt-4.1', baseUrl: 'https://api.openai.com/v1/chat/completions', needsUrl: false, needsKey: true },
  anthropic: { model: 'claude-sonnet-4-20250514', baseUrl: 'https://api.anthropic.com/v1/messages', needsUrl: false, needsKey: true },
  openrouter: { model: 'anthropic/claude-sonnet-4', baseUrl: 'https://openrouter.ai/api/v1/chat/completions', needsUrl: false, needsKey: true },
  ollama: { model: 'qwen2.5:14b', baseUrl: 'http://localhost:11434/v1/chat/completions', needsUrl: true, needsKey: false },
  lmstudio: { model: 'local-model', baseUrl: 'http://localhost:1234/v1/chat/completions', needsUrl: true, needsKey: false },
  custom: { model: 'custom-model', baseUrl: 'http://localhost:8000/v1/chat/completions', needsUrl: true, needsKey: false },
};

async function refreshTabBanner() {
  try {
    const isExtPage = (tab) => /^(chrome|moz|safari-web)-extension:\/\//.test(tab?.url || '');
    const focused = await ext.tabs.query({ active: true, lastFocusedWindow: true });
    let tab = focused.find((t) => !isExtPage(t));
    if (!tab) {
      const normal = await ext.tabs.query({ active: true, windowType: 'normal' });
      tab = normal.find((t) => !isExtPage(t)) || normal[0] || focused[0];
    }
    if (tab) els.activeTabTitle.textContent = (tab.title || 'Tab') + ' — ' + (tab.url || '');
  } catch {}
}

ext.tabs?.onActivated?.addListener(refreshTabBanner);
ext.tabs?.onUpdated?.addListener(refreshTabBanner);
refreshTabBanner();

(async () => {
  try {
    const res = await ext.storage?.local?.get(['browserpilotConfig']);
    if (res?.browserpilotConfig) {
      Object.assign(config, res.browserpilotConfig);
      if (config.provider === 'gemini' && config.model === 'gemini-2.5-flash') {
        config.model = DEFAULTS.gemini.model;
        await ext.storage?.local?.set({ browserpilotConfig: config });
      }
    }
  } catch {}
  syncSettingsUI();
})();

function syncSettingsUI() {
  els.providerSelect.value = config.provider;
  els.modelInput.value = config.model;
  els.baseUrlInput.value = config.baseUrl;
  els.apiKeyInput.value = config.apiKey;
  const d = DEFAULTS[config.provider];
  els.baseUrlField.classList.toggle('hidden', !d.needsUrl);
  els.keyField.classList.toggle('hidden', !d.needsKey && config.provider !== 'custom');
  els.providerSummary.textContent = config.provider + ' · ' + config.model;
}

els.providerSelect.addEventListener('change', () => {
  const p = els.providerSelect.value;
  const d = DEFAULTS[p];
  config.provider = p;
  config.model = d.model;
  config.baseUrl = d.baseUrl;
  syncSettingsUI();
});

els.toggleSettings.addEventListener('click', () => {
  els.settingsPanel.classList.toggle('hidden');
});

els.saveSettings.addEventListener('click', () => {
  config.provider = els.providerSelect.value;
  config.model = els.modelInput.value.trim();
  config.baseUrl = els.baseUrlInput.value.trim();
  config.apiKey = els.apiKeyInput.value.trim();
  Promise.resolve(ext.storage?.local?.set({ browserpilotConfig: config })).catch(() => {});
  els.settingsPanel.classList.add('hidden');
  syncSettingsUI();
});

els.clearChat.addEventListener('click', () => {
  els.chatLog.innerHTML = '';
});

async function execTabTool(toolName, args) {
  try {
    return await ext.runtime.sendMessage({ type: 'BROWSERPILOT_EXEC_TOOL', toolName, args });
  } catch (err) {
    return { ok: false, error: err?.message || 'Extension messaging failed.' };
  }
}

function appendMsg(role, text) {
  const empty = els.chatLog.querySelector('.empty-state');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  const stepsEl = document.createElement('div');
  stepsEl.className = 'steps';
  const bodyEl = document.createElement('div');
  bodyEl.textContent = text;
  if (role === 'assistant') div.appendChild(stepsEl);
  div.appendChild(bodyEl);
  els.chatLog.appendChild(div);
  els.chatLog.scrollTop = els.chatLog.scrollHeight;
  return { stepsEl, bodyEl };
}

function setTabOperating(active, actionText) {
  try {
    Promise.resolve(
      ext.runtime?.sendMessage?.({
        type: 'BROWSERPILOT_SET_OPERATING',
        active,
        actionText: actionText || '',
      })
    ).catch(() => {});
  } catch {}
}

ext.runtime?.onMessage?.addListener((msg) => {
  if (msg?.type === 'BROWSERPILOT_USER_ABORT' && abortController) {
    abortController.abort();
  }
});

function waitForHumanVerification(reason, view, stepLines, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    els.hitlReason.textContent =
      reason + ' Complete it directly in the browser tab, then click Resume.';
    els.hitlBanner.classList.remove('hidden');
    els.stepStatus.textContent = 'Paused — human verification';
    view.bodyEl.textContent = 'Paused: ' + reason;
    stepLines.push('|| paused for human verification');
    view.stepsEl.textContent = stepLines.join('\n');
    setTabOperating(true, 'Paused — complete verification in tab');

    const cleanup = () => {
      els.hitlBanner.classList.add('hidden');
      els.hitlResumeBtn.removeEventListener('click', onResume);
      els.hitlCancelBtn.removeEventListener('click', onCancel);
      signal.removeEventListener('abort', onAbort);
    };

    const onResume = () => {
      cleanup();
      els.stepStatus.textContent = 'Running autonomously...';
      setTabOperating(true, 'Resuming...');
      stepLines.push('|> resumed after human verification');
      view.stepsEl.textContent = stepLines.join('\n');
      resolve();
    };

    const onCancel = () => {
      cleanup();
      if (abortController) abortController.abort();
      reject(new DOMException('Cancelled during human verification', 'AbortError'));
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    els.hitlResumeBtn.addEventListener('click', onResume);
    els.hitlCancelBtn.addEventListener('click', onCancel);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function executeToolWithHITL(toolName, args, view, stepLines, signal) {
  stepLines.push('-> ' + toolName + ' ' + JSON.stringify(args || {}));
  view.stepsEl.textContent = stepLines.join('\n');

  let result = await execTabTool(toolName, args || {});

  while (result?.humanRequired || result?.humanVerificationRequired) {
    const reason =
      result.reason ||
      result.humanVerificationReason ||
      'CAPTCHA or human verification detected.';
    await waitForHumanVerification(reason, view, stepLines, signal);

    if (toolName === 'get_page_context') {
      result = await execTabTool('get_page_context', args || {});
    } else {
      return {
        ok: false,
        resumedAfterHumanVerification: true,
        message:
          'User completed manual verification. Call get_page_context to inspect the updated page before continuing.',
      };
    }
  }

  return result;
}

async function runAgent(promptText) {
  abortController = new AbortController();
  els.sendBtn.classList.add('hidden');
  els.stopBtn.classList.remove('hidden');
  els.hitlBanner.classList.add('hidden');
  els.stepStatus.textContent = 'Running autonomously...';
  setTabOperating(true, 'Inspecting tab...');

  appendMsg('user', promptText);
  const view = appendMsg('assistant', 'Inspecting tab...');
  const stepLines = [];

  try {
    if (config.provider === 'gemini') {
      const contents = [{ role: 'user', parts: [{ text: promptText }] }];
      while (!abortController.signal.aborted) {
        const res = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(config.model) + ':generateContent?key=' + encodeURIComponent(config.apiKey),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: abortController.signal,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
              contents,
              tools: [{ functionDeclarations: TOOLS }],
            }),
          }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || 'Gemini error');
        const cand = data.candidates?.[0]?.content;
        const parts = cand?.parts || [];
        const text = parts.filter((p) => p.text).map((p) => p.text).join('\n');
        if (text) view.bodyEl.textContent = text;
        const calls = parts.filter((p) => p.functionCall);
        if (!calls.length) break;
        contents.push(cand);
        const fnResps = [];
        for (const p of calls) {
          const fc = p.functionCall;
          const result = await executeToolWithHITL(fc.name, fc.args || {}, view, stepLines, abortController.signal);
          fnResps.push({ functionResponse: { name: fc.name, response: { result } } });
        }
        contents.push({ role: 'user', parts: fnResps });
      }
    } else if (config.provider === 'anthropic') {
      const messages = [{ role: 'user', content: promptText }];
      while (!abortController.signal.aborted) {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': config.apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          signal: abortController.signal,
          body: JSON.stringify({
            model: config.model,
            max_tokens: 2048,
            system: SYSTEM_PROMPT,
            tools: TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
            messages,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || 'Anthropic error');
        const blocks = data.content || [];
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
        if (text) view.bodyEl.textContent = text;
        const uses = blocks.filter((b) => b.type === 'tool_use');
        if (!uses.length) break;
        messages.push({ role: 'assistant', content: blocks });
        const results = [];
        for (const u of uses) {
          const result = await executeToolWithHITL(u.name, u.input || {}, view, stepLines, abortController.signal);
          results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(result) });
        }
        messages.push({ role: 'user', content: results });
      }
    } else {
      const endpoint = config.baseUrl || DEFAULTS[config.provider].baseUrl;
      const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: promptText },
      ];
      while (!abortController.signal.aborted) {
        const headers = { 'Content-Type': 'application/json' };
        if (config.apiKey) headers['Authorization'] = 'Bearer ' + config.apiKey;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          signal: abortController.signal,
          body: JSON.stringify({
            model: config.model,
            messages,
            tools: TOOLS.map((t) => ({ type: 'function', function: t })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error?.message || 'Endpoint error');
        const msg = data.choices?.[0]?.message;
        if (msg?.content) view.bodyEl.textContent = msg.content;
        const tcs = msg?.tool_calls || [];
        if (!tcs.length) break;
        messages.push(msg);
        for (const tc of tcs) {
          const args = JSON.parse(tc.function.arguments || '{}');
          const result = await executeToolWithHITL(tc.function.name, args, view, stepLines, abortController.signal);
          messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
        }
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      view.bodyEl.textContent = 'Stopped by user.';
    } else {
      view.bodyEl.textContent = 'Error: ' + (err.message || 'Request failed');
    }
  } finally {
    setTabOperating(false, '');
    els.hitlBanner.classList.add('hidden');
    els.sendBtn.classList.remove('hidden');
    els.stopBtn.classList.add('hidden');
    els.stepStatus.textContent = 'Autonomous mode';
    abortController = null;
  }
}

els.stopBtn.addEventListener('click', () => {
  if (abortController) abortController.abort();
});

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = els.promptInput.value.trim();
  if (!val || abortController) return;
  els.promptInput.value = '';
  runAgent(val);
});
