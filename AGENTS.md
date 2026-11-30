# AGENTS.md

Shared instructions and project reference for AI coding agents (Claude, Codex, Gemini, etc.) working in this repository.

## Project Overview

**BrowserPilot** (`1.0.0`) is a Manifest V3 Chrome extension that adds a model-agnostic autonomous browser agent to the Chrome Side Panel. It inspects the active tab's DOM and executes actions (clicking, typing, selecting, scrolling, navigating, and extracting data) through a tool-calling loop against cloud or local LLMs.

- **Stack:** Vanilla HTML, CSS, and JavaScript (no bundler, transpiler, `package.json`, or runtime dependencies).
- **Platform:** Google Chrome Extensions API (Manifest V3).

## Repository Structure

- `manifest.json` — MV3 manifest declaring permissions (`sidePanel`, `activeTab`, `scripting`, `tabs`, `storage`), host permissions (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`), the side panel entrypoint, background service worker (`type: "module"`), and content script (`<all_urls>`, `document_idle`).
- `background.js` — MV3 service worker that enables opening the side panel from the toolbar icon (`openPanelOnActionClick: true`), routes messages between the side panel and active tab, performs `navigate_tab` via `chrome.tabs.update`, and ensures `content.js` is injected via `BROWSERPILOT_PING` / `chrome.scripting.executeScript`.
- `sidepanel.html` — Side panel markup: header, active tab banner, collapsible provider settings form, chat log, and prompt composer with `Run` / `Stop` controls.
- `sidepanel.css` — Side panel styling with CSS custom properties and `@media (prefers-color-scheme: dark)` support.
- `sidepanel.js` — Autonomous agent runtime (`runAgent`), provider defaults (`DEFAULTS`), settings persistence in `chrome.storage.local` (`browserpilotConfig`), tool declarations (`TOOLS`), and direct `fetch` adapters for:
  - Google Gemini (`generativelanguage.googleapis.com/v1beta/models/...:generateContent`)
  - Anthropic Claude (`api.anthropic.com/v1/messages` with `anthropic-dangerous-direct-browser-access: true`)
  - OpenAI-compatible chat completions (`openai`, `openrouter`, `ollama`, `lmstudio`, `custom`)
- `content.js` — Injected IIFE (guarded by `window.__browserpilotLoaded`) that indexes visible interactive DOM elements with `data-browserpilot-id` (`e1`–`e120`), captures page context, executes DOM actions, and renders the in-page operating overlay (blue border frame, virtual cursor, element highlight, and bottom HUD with an abort `Stop` button).
- `README.md` — Manual unpacked installation steps and CORS setup notes for Ollama and LM Studio.

## Architecture & Message Protocol

1. **User prompt -> Agent loop (`sidepanel.js`):**
   - `runAgent(promptText)` sends `SYSTEM_PROMPT`, conversation history, and `TOOLS` to the selected LLM provider inside an `AbortController`-managed loop.
   - Each tool call invokes `execTabTool(name, args)` -> sends `BROWSERPILOT_EXEC_TOOL` to `background.js`.
2. **Service worker routing (`background.js`):**
   - `BROWSERPILOT_SET_OPERATING`: injects `content.js` if needed and sends `BROWSERPILOT_OPERATING_UI` (`active`, `actionText`) to the active tab.
   - `BROWSERPILOT_EXEC_TOOL`: handles `navigate_tab` directly (updating the active tab URL and waiting 1200ms); forwards all other tools as `BROWSERPILOT_DOM_ACTION` to `content.js`.
3. **DOM execution & abort (`content.js`):**
   - `BROWSERPILOT_PING`: readiness check for `ensureContentScript`.
   - `BROWSERPILOT_OPERATING_UI`: toggles `#browserpilot-operating-frame`, `#browserpilot-operating-hud`, and `#browserpilot-virtual-cursor`.
   - `BROWSERPILOT_DOM_ACTION`: runs `executeAction(toolName, args)` and returns `{ ok, ... }` or `{ ok: false, error }`.
   - Clicking the in-page HUD `Stop` button sends `BROWSERPILOT_USER_ABORT` to abort `abortController` in `sidepanel.js`.

### Tools Contract

Defined in `TOOLS` (`sidepanel.js`) and implemented across `background.js` and `content.js`:

- `get_page_context({ includeText })` -> `content.js` (`capturePageContext`, max 120 visible interactive elements, up to 4500 chars of `document.body.innerText`)
- `click_element({ agentId, selector })` -> `content.js`
- `type_text({ agentId, text, pressEnter })` -> `content.js` (also supports `append` in `executeAction` and `contenteditable` elements)
- `select_option({ agentId, value })` -> `content.js`
- `scroll_page({ direction, agentId })` -> `content.js` (also supports `amount` in `executeAction`)
- `navigate_tab({ url })` -> `background.js`
- `extract_data({ selector })` -> `content.js` (supports optional `limit` defaulting to 25)
- `wait_briefly({ ms })` -> implemented in `content.js` (`100`–`2000`ms), not currently declared in `TOOLS` in `sidepanel.js`

## Development & Testing

There is currently **no build system, linter, or automated test suite** in this repository.

- **Load / Reload locally:**
  1. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
  2. Click **Load unpacked** and select this repository root.
  3. After editing files, click the extension's **Reload** button in `chrome://extensions` (and refresh open web tabs so the updated `content.js` is active).
- **Local LLM testing:**
  - Ollama: `OLLAMA_ORIGINS="chrome-extension://*" ollama serve` (or `OLLAMA_ORIGINS=*`).
  - LM Studio: enable CORS in Local Server settings on port `1234`.
- **Debugging:**
  - Background worker logs: Inspect **service worker** from `chrome://extensions`.
  - Side panel logs/network: Right-click inside the Side Panel -> **Inspect**.
  - Content script logs: Inspect the active webpage's DevTools console.

## Conventions & Guardrails

- **Keep it zero-build vanilla JS/HTML/CSS** unless explicitly asked to introduce tooling or dependencies.
- **Respect Manifest V3 CSP:** No inline `<script>` tags or `eval()` in extension pages (`sidepanel.html` loads `sidepanel.js` as a module).
- **Keep tool schemas and executors in sync:** Any change to tool names, parameters, or return shapes must align across `TOOLS` in `sidepanel.js` (plus all three provider payload/result formats: Gemini, Anthropic, and OpenAI-compatible) and the handlers in `background.js` / `content.js`.
- **Mark overlay DOM nodes as ignored:** Every element injected into host pages by `content.js` must carry `data-browserpilot-ignore="true"` so `capturePageContext` does not index BrowserPilot's own UI.
- **Framework-safe DOM input:** Use `setNativeValue` and dispatch `input` / `change` events when modifying form controls in `content.js` so React/Vue/controlled inputs pick up changes.
- **Restricted pages:** `chrome://` and extension-restricted pages cannot be scripted; preserve graceful error responses in `background.js` rather than throwing unhandled rejections.
- **Secrets:** Never hardcode or commit API keys. User API keys remain strictly local in `chrome.storage.local` (`browserpilotConfig`).
