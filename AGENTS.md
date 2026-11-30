# AGENTS.md

Shared instructions and project reference for AI coding agents (Claude, Codex, Gemini, etc.) working in this repository.

## Project Overview

**BrowserPilot** (`1.0.0`) is a cross-browser Manifest V3 WebExtension (Chrome, Edge, Brave, Arc, Firefox, Safari) that adds a model-agnostic autonomous browser agent to the browser's sidebar or a companion popup window. It inspects the active tab's DOM and executes actions (clicking, typing, selecting, scrolling, navigating, and extracting data) through a tool-calling loop against cloud or local LLMs.

- **Stack:** Vanilla HTML, CSS, and JavaScript (no bundler, transpiler, `package.json`, or runtime dependencies).
- **Platform:** WebExtensions API (Manifest V3) via `const ext = globalThis.browser ?? globalThis.chrome;`.

## Repository Structure

- `manifest.json` — Chromium MV3 manifest (directly loadable in Chrome/Edge/Brave) declaring permissions (`sidePanel`, `activeTab`, `scripting`, `tabs`, `storage`), host permissions (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`), the side panel entrypoint, background service worker (`type: "module"`), and content script (`<all_urls>`, `document_idle`).
- `scripts/build.mjs` — Zero-dependency Node script (`node scripts/build.mjs`) that emits browser-specific bundles into `dist/chrome/`, `dist/firefox/` (`sidebar_action`, `background.scripts`, `browser_specific_settings`), and `dist/safari/` (`background.scripts` + `persistent: false`, companion window UI fallback).
- `background.js` — Cross-browser MV3 background script that configures Chrome's `sidePanel`, opens Firefox's `sidebarAction` on toolbar click, or opens/focuses a `420x760` companion popup window on browsers without a sidebar API. Routes messages between the panel and active normal-window tab, performs `navigate_tab` via `ext.tabs.update`, and ensures `content.js` is injected via `BROWSERPILOT_PING` / `ext.scripting.executeScript`.
- `sidepanel.html` — Side panel markup: header, active tab banner, collapsible provider settings form, chat log, and prompt composer with `Run` / `Stop` controls.
- `sidepanel.css` — Side panel styling with CSS custom properties and `@media (prefers-color-scheme: dark)` support.
- `sidepanel.js` — Autonomous agent runtime (`runAgent`), provider defaults (`DEFAULTS`), settings persistence in `ext.storage.local` (`browserpilotConfig`), tool declarations (`TOOLS`), and direct `fetch` adapters for:
  - Google Gemini (`generativelanguage.googleapis.com/v1beta/models/...:generateContent`)
  - Anthropic Claude (`api.anthropic.com/v1/messages` with `anthropic-dangerous-direct-browser-access: true`)
  - OpenAI-compatible chat completions (`openai`, `openrouter`, `ollama`, `lmstudio`, `custom`)
- `content.js` — Injected IIFE (guarded by `window.__browserpilotLoaded`) that indexes visible interactive DOM elements with `data-browserpilot-id` (`e1`–`e120`), captures page context, executes DOM actions, and renders the in-page operating overlay (blue border frame, virtual cursor, element highlight, and bottom HUD with an abort `Stop` button).
- `README.md` — Installation steps across Chrome/Chromium, Firefox, and Safari plus CORS setup notes for Ollama and LM Studio.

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

There is currently **no linter or automated test suite** in this repository (`scripts/build.mjs` only generates browser-specific `dist/` bundles using Node's built-in `fs`/`path`).

- **Load / Reload locally:**
  - **Chrome / Chromium:** Load repo root (or `dist/chrome/`) via `chrome://extensions` -> **Developer mode** -> **Load unpacked**.
  - **Firefox:** Run `node scripts/build.mjs`, open `about:debugging#/runtime/this-firefox`, and load `dist/firefox/manifest.json`.
  - **Safari:** Run `node scripts/build.mjs` and convert `dist/safari/` with `xcrun safari-web-extension-converter dist/safari`.
  - After editing files, rebuild (`node scripts/build.mjs` if using `dist/`) and click **Reload** on the extension, then refresh open web tabs so the updated `content.js` is active.
- **Local LLM testing:**
  - Ollama: `OLLAMA_ORIGINS="chrome-extension://*,moz-extension://*,safari-web-extension://*" ollama serve` (or `OLLAMA_ORIGINS=*`).
  - LM Studio: enable CORS in Local Server settings on port `1234`.
- **Debugging:**
  - Background worker logs: Inspect **service worker** / background page from the browser's extensions page.
  - Side panel logs/network: Right-click inside the Side Panel -> **Inspect**.
  - Content script logs: Inspect the active webpage's DevTools console.

## Conventions & Guardrails

- **Keep it zero-dependency vanilla JS/HTML/CSS** (built-in Node APIs only in `scripts/build.mjs`) unless explicitly asked to introduce tooling or dependencies.
- **Keep extension APIs cross-browser:** Use `ext` (`globalThis.browser ?? globalThis.chrome`) and Promise-compatible WebExtension calls across `background.js`, `sidepanel.js`, and `content.js`; avoid adding Chrome-only APIs without a feature check and fallback.
- **Respect Manifest V3 CSP:** No inline `<script>` tags or `eval()` in extension pages (`sidepanel.html` loads `sidepanel.js` as a module).
- **Keep tool schemas and executors in sync:** Any change to tool names, parameters, or return shapes must align across `TOOLS` in `sidepanel.js` (plus all three provider payload/result formats: Gemini, Anthropic, and OpenAI-compatible) and the handlers in `background.js` / `content.js`.
- **Mark overlay DOM nodes as ignored:** Every element injected into host pages by `content.js` must carry `data-browserpilot-ignore="true"` so `capturePageContext` does not index BrowserPilot's own UI.
- **Framework-safe DOM input:** Use `setNativeValue` and dispatch `input` / `change` events when modifying form controls in `content.js` so React/Vue/controlled inputs pick up changes.
- **Human-in-the-loop CAPTCHA guardrails:** Never automate, solve, click, or bypass CAPTCHAs or anti-bot gates. `content.js` (`detectHumanVerification`, `isCaptchaElement`) must continue blocking CAPTCHA-targeted actions with `{ ok: false, humanRequired: true }` and flagging visible verification pages with `humanVerificationRequired: true` so `executeToolWithHITL` in `sidepanel.js` pauses for manual user completion.
- **Restricted pages:** `chrome://`, `about:`, and extension-restricted pages cannot be scripted; preserve graceful error responses in `background.js` rather than throwing unhandled rejections.
- **Secrets:** Never hardcode or commit API keys. User API keys remain strictly local in `storage.local` (`browserpilotConfig`).
