# BrowserPilot Code Review Checklist

Detailed per-pillar inspection criteria for BrowserPilot (`manifest.json`, `background.js`, `content.js`, `sidepanel.html`, `sidepanel.css`, `sidepanel.js`, `scripts/build.mjs`, `README.md`, `AGENTS.md`).

---

## 1. Operability
- **Cross-browser MV3 compatibility:** Uses `const ext = globalThis.browser ?? globalThis.chrome;` with feature detection before Chrome-only (`sidePanel`), Firefox-only (`sidebarAction`), or Safari companion-window APIs.
- **Ephemeral background lifecycle:** No reliance on long-lived in-memory globals across Chrome service worker / Safari `persistent: false` suspension (e.g., companion popup lookup uses `ext.tabs.query`, not stale window IDs).
- **Tab pinning & cleanup:** Agent runs pin `targetTabId` once at start, propagate `tabId` on every tool/overlay message, and clean up overlays via `browserpilot-panel` port `onDisconnect` and `pagehide`.
- **Graceful failure on restricted targets:** `chrome://`, `about:`, `edge://`, `brave://`, `view-source:`, extension pages, and closed tabs return `{ ok: false, error }` without unhandled promise rejections.
- **Firefox MV3 permissions:** On-demand injection handles ungranted optional `host_permissions` with actionable Add-ons Manager guidance.
- **Build safety:** `scripts/build.mjs` validates CLI targets and source files *before* any `fs.rmSync` / directory mutation, and copies all required files/icons cleanly into `dist/{chrome,firefox,safari}`.

## 2. Accuracy & Security
- **Cross-file message contracts:** Every `BROWSERPILOT_*` message type and payload shape matches across `sidepanel.js`, `background.js`, and `content.js`, and `background.js` enforces `isPanelSender(sender)` on privileged routes.
- **Tool schema parity:** `TOOLS` in `sidepanel.js` matches exact tool names, parameters, `required` arrays, enums, and return shapes in `background.js` and `content.js`.
- **LLM adapter fidelity:**
  - Safe `res.text()` + `try/catch` `JSON.parse` before checking `res.ok`.
  - Gemini uses `x-goog-api-key` header (not `?key=`), filters `thought: true`, checks `blockReason`/`finishReason`.
  - Anthropic uses configured `baseUrl`, adequate `max_tokens`, `is_error: true` on failed tools, and checks `stop_reason`.
  - OpenAI-compatible guards `tc.id`/`tc.function`, parses object/string `arguments` safely, and handles array `msg.content`.
- **Secret & data safety:**
  - `<input type="password">` values redacted (`[REDACTED]`) in `capturePageContext` and never logged in plaintext.
  - Per-provider credential isolation: cloud API keys never leak to Ollama, LM Studio, or other providers.
  - `navigate_tab` rejects empty/disallowed schemes (`javascript:`, `file:`, `data:`, `chrome:`) and resolves relative paths against the active tab origin; cross-origin `host:port` confirmation in `sidepanel.js` matches `background.js` URL resolution identically.
- **CAPTCHA / HITL guardrails:** Never weaken or bypass `detectHumanVerification` or `isCaptchaElement`. Visible widgets trigger `humanRequired` / `humanVerificationRequired` and pause; invisible buttons (`data-size="invisible"`) do not cause false-positive infinite loops.
- **MV3 CSP & XSS:** Zero inline `<script>` tags, zero `eval()`, zero inline `on*=` attributes in `sidepanel.html`; dynamic chat/status DOM writes use `textContent` (no unsanitized `innerHTML`).

## 3. Broken Features & Regressions
- **DOM actions:** `get_page_context`, `click_element`, `type_text` (framework-safe `setNativeValue`, `contenteditable`, `append`, `pressEnter`, file/disabled/readOnly guards), `select_option`, `scroll_page`, `extract_data`, `wait_briefly`, and `navigate_tab` all behave accurately across light DOM and open Shadow DOM.
- **Overlay isolation:** Every injected overlay host/node carries `data-browserpilot-ignore="true"`, lives in isolated Shadow DOM, never leaks into `capturePageContext`/`findEl`/`extract_data`, and clears on Stop, completion, error, or panel disconnect.
- **Abort & HITL races:** Clicking either the side panel **Stop** button or the in-page HUD **Stop** button immediately stops in-flight sleeps and remaining tool calls in multi-tool turns, and filters `BROWSERPILOT_USER_ABORT` by pinned tab.
- **Settings & UI:** Draft provider edits do not mutate active runs before Save; legacy configs migrate cleanly; `Clear` cannot corrupt an active run; keyboard submit, overflow wrapping, and ARIA attributes remain intact.
- **Zero-dependency rule:** No third-party runtime packages, bundlers, or `package.json` dependencies introduced unless explicitly requested.

## 4. Efficiency
- **LLM token & payload bounds:** `capturePageContext` caps indexed elements (120), text preview (4,500 chars), field values, and `<option>` lists; `extract_data` clamps `limit` (`1..100`); conversation history is bounded.
- **Runaway-loop protection:** Every provider loop enforces `MAX_STEPS` and a consecutive-failure circuit breaker.
- **Event-driven waits over fixed sleeps:** Navigation awaits `tabs.onUpdated` (`status === 'complete'`) + `tabs.onRemoved` with a bounded timeout rather than blind delays; actions do not add unnecessary post-click sleeps that race with navigation.
- **Leak & churn prevention:** Event listeners, timeouts (`highlightTimer`, navigation timeout, abort listeners), and stale `[data-browserpilot-id]` / overlay nodes are cleaned up properly; `tabs.onUpdated` handlers ignore irrelevant background tab churn.

## 5. Documentation
- **`README.md` sync:** Reflects all declared tools and parameters, accurate permissions (on-demand injection, `host_permissions`, Firefox MV3 permission grant steps), install/rebuild steps (`node scripts/build.mjs`), and local LLM CORS setup.
- **`AGENTS.md` sync:** Architecture notes, repository structure, tool contracts, and testing instructions stay accurate when files or protocols change.
- **Manifest polish:** Browser-neutral base description and target-appropriate action/sidebar titles across Chrome, Firefox, and Safari builds.

## 6. Testing Evidence
- **Baseline suite:** `node .agents/skills/local-testing/scripts/verify-extension.mjs` executed on the exact reviewed diff with all checks passing (`0` failures).
- **Live browser E2E suite:** `node .agents/skills/local-testing/scripts/live-browser-test.mjs` executed against real Chrome/Chromium with all checks passing and zero uncaught exceptions across SW, side panel, and webpage.
- **Feature-specific proof:** New features or bug fixes include targeted automated assertions (in `live-browser-test.mjs`, `verify-extension.mjs`, or a dedicated VM test) covering both happy path and failure/edge cases.
- **Honest gap reporting:** Any unverified environments (e.g., Firefox, Safari Xcode conversion, real cloud/local LLM endpoints) are explicitly documented rather than assumed passing.
