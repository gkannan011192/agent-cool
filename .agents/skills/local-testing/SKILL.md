---
name: local-testing
description: >-
  Local testing and verification workflow for BrowserPilot. Use this skill whenever
  testing, validating, or regressing new features, tools, LLM providers, DOM actions,
  CAPTCHA/HITL guardrails, or cross-browser packaging changes in this repository.
---

# BrowserPilot Local Testing Skill

BrowserPilot is a zero-dependency vanilla HTML/CSS/JS Manifest V3 WebExtension (`chrome`, `firefox`, `safari`). Use this procedure to test any new feature locally—combining static/VM checks, automated live Chrome E2E checks, and cross-browser manual checks.

## 1. Run the Automated Static, Build & VM Suite

Run the zero-dependency baseline verification script first:

```bash
node .agents/skills/local-testing/scripts/verify-extension.mjs
```

[verify-extension.mjs](./scripts/verify-extension.mjs) verifies:
- **Syntax:** `node --check` on `background.js`, `content.js`, `sidepanel.js`, and `scripts/build.mjs`.
- **Cross-browser build & safety:** Runs `node scripts/build.mjs`, confirms invalid/path-traversal targets exit non-zero with no side effects, validates `dist/{chrome,firefox,safari}` MV3 manifests and PNG icon dimensions, and checks byte-for-byte sync between root files and `dist/`.
- **Cross-file contracts & CSP:** Confirms every tool in `sidepanel.js` `TOOLS` has a handler in `background.js`/`content.js` and docs in `README.md`, every `BROWSERPILOT_*` message type has both sender and receiver, `globalThis.browser ?? globalThis.chrome` is preserved, and `sidepanel.html` has no inline scripts or inline `on*=` handlers.
- **Node VM smoke tests:** Exercises `background.js` (sender validation, URL scheme/relative-path resolution, navigation port-close recovery, multi-tab tool guards for `list_tabs`/`open_tab`/`switch_tab`/`close_tab`, missing-tab `tabClosed: true` handling, and `BROWSERPILOT_PIN_TABS` multi-tab port-disconnect overlay cleanup) and `content.js` (`BROWSERPILOT_PING`, CAPTCHA `humanRequired: true` blocking, and password field redaction).

## 2. Run the Automated Live Browser E2E Suite (Real Chrome/Chromium via CDP)

Run the zero-dependency live browser runner to test the real unpacked MV3 extension (`dist/chrome/`) inside an actual Chrome/Edge/Chromium instance against a local fixture web app and deterministic mock OpenAI-compatible LLM server (no API keys or network required):

```bash
node .agents/skills/local-testing/scripts/live-browser-test.mjs
```

Options:
- `--headed` — Show the live browser window while tests execute.
- `--screenshots` — Capture multi-tab verification PNGs into `docs/screenshots/multi-tab/` via CDP `Page.captureScreenshot`.
- `BROWSER_BIN=/path/to/browser` — Override auto-detected Chrome/Edge/Brave/Chromium binary.

[live-browser-test.mjs](./scripts/live-browser-test.mjs) verifies in a real browser:
1. **Unpacked MV3 load & settings persistence:** Loads `dist/chrome/` via CDP `Extensions.loadUnpacked`, saves provider settings in `sidepanel.html`, reloads the panel, and verifies `chrome.storage.local` persistence.
2. **Full E2E autonomous run on live DOM:** Exercises `get_page_context` (real open Shadow DOM indexing, `<input type="password">` `[REDACTED]`, invisible `data-size="invisible"` reCAPTCHA non-blocking), `type_text`, `select_option`, `click_element` (light DOM + Shadow DOM mutations), `extract_data` (live overlay excluded), and `navigate_tab` (`/checkout` load completion + overlay cleanup).
3. **Cross-origin navigation HITL gate:** Confirms unrequested cross-origin `host:port` navigation pauses with `#hitl-banner` and clicking **Deny** keeps the tab on the original origin.
4. **In-page Shadow DOM HUD Stop / Abort:** Confirms `#browserpilot-overlay-host` renders with `data-browserpilot-ignore="true"` and clicking its Shadow DOM **Stop** button halts the run with `"Stopped by user."` and removes the overlay.
5. **Visible CAPTCHA HITL guardrail:** Navigates to a visible mock CAPTCHA fixture, confirms `#hitl-banner` pauses for human verification without clicking the widget, and cancels cleanly.
6. **Multi-tab E2E workflow:** Runs `list_tabs` → `open_tab('/second')` (background tab, operating overlay rendered) → `get_page_context` & `extract_data` on `/second` → `switch_tab` back to root → `close_tab` on agent-owned tab succeeds → `close_tab` on root tab rejected.
7. **Multi-tab `switch_tab` HITL gate:** Opens a separate user tab (`/user-tab`), verifies `switch_tab` to that non-allowed tab pauses with `#hitl-banner`, and clicking **Deny** blocks switching and keeps overlays off the user tab.
8. **Panel-close multi-tab overlay cleanup:** Opens a second tab mid-run, closes the panel window, and verifies `background.js` `port.onDisconnect` (`BROWSERPILOT_PIN_TABS`) automatically removes `#browserpilot-overlay-host` from ALL pinned tabs.
9. **Zero runtime exceptions:** Asserts zero uncaught exceptions across the MV3 service worker, side panel, and active webpages.

> Note: Running `live-browser-test.mjs` binds a local `127.0.0.1` port and spawns Chrome with a temporary `--user-data-dir`, so in sandboxed agent environments run it with `BypassSandbox: true` (after confirming sandboxed execution is blocked).

## 3. Extend Tests for Any New Feature

Whenever adding a new tool, provider, DOM action, UI control, or guardrail:
- Add a scenario or assertion to [live-browser-test.mjs](./scripts/live-browser-test.mjs) (fixture HTML + mock LLM route) to test the feature end-to-end in real Chrome.
- Add unit/edge-case coverage in [verify-extension.mjs](./scripts/verify-extension.mjs) or a targeted Node `vm` script for failure modes hard to reproduce cleanly in E2E (e.g., malformed tool JSON, non-JSON 502 HTML errors, provider key isolation, consecutive-failure circuit breakers, restricted `chrome://` tabs).

## 4. Cross-Browser & Real-LLM Manual Checks (Firefox, Safari, Live Providers)

When changes affect manifests, packaging, browser-specific APIs, or real LLM provider adapters, also verify manually:
- **Firefox 109+:** Run `node scripts/build.mjs`, load `dist/firefox/manifest.json` via `about:debugging#/runtime/this-firefox`, and grant site access in **Add-ons Manager → BrowserPilot → Permissions**.
- **Safari (macOS):** Run `node scripts/build.mjs`, convert via `xcrun safari-web-extension-converter dist/safari`, and test the companion popup window flow.
- **Local LLM CORS:**
  - Ollama: `OLLAMA_ORIGINS="chrome-extension://*,moz-extension://*,safari-web-extension://*" ollama serve`
  - LM Studio: enable **CORS** in Local Server settings (port `1234`).
- **DevTools consoles:** Check the service worker, side panel, and active tab consoles for any browser-specific warnings or CSP messages.

## 5. God Mode Zero-Footprint Isolation Check (PR Requirement)

Run the dedicated `god-mode-isolation-testing` suite to verify in real Chrome that God Mode produces zero DOM mutations, zero injected overlay/attribute nodes, zero synthetic input/pointer events, zero extension-triggered focus shifts, and blocks mutating/tab-switching tools:

```bash
node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs
```

## 6. Validation Criteria

Do not mark a feature as tested until:
1. `node .agents/skills/local-testing/scripts/verify-extension.mjs` exits `0` with all checks passing.
2. `node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs` exits `0` with `6/6` checks passing.
3. `node .agents/skills/local-testing/scripts/live-browser-test.mjs` exits `0` with all live Chrome E2E checks passing (when interactive/non-God-Mode flows are under test).
4. Any new feature-specific assertions pass, and any untested browser targets (Firefox/Safari/live cloud APIs) are explicitly noted in your summary.
