---
name: god-mode-isolation-testing
description: >-
  Local zero-footprint isolation verification for AgentHelper God Mode.
  Verifies in real Chrome via CDP that God Mode produces zero DOM mutations,
  zero injected overlay/attribute nodes, zero synthetic input/keyboard events,
  zero extension-triggered tab/window focus shifts, and blocks all mutating
  tools. Required to pass before every PR.
---

# God Mode Zero-Footprint Isolation Testing Skill

Use this skill to verify locally that **God Mode** (`incognito: true` / `INCOGNITO_TOOLS`) operates strictly read-only with zero client-side DOM, event, or tab-focus footprint.

> **Scope note:** This suite verifies client-side extension isolation against a local monitoring fixture in real Chrome (DOM `MutationObserver`, synthetic event listeners, and `blur`/`visibilitychange` listeners). It does not probe live third-party sites or guarantee behavior against proprietary external proctoring/monitoring systems.

## When to Run

- Before opening or updating **any** Pull Request (enforced by `create-pr` and `.github/PULL_REQUEST_TEMPLATE.md`).
- Whenever modifying `sidepanel.js`, `content.js`, `background.js`, `INCOGNITO_TOOLS`, or overlay/DOM capture logic.

## Command

```bash
node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs
```

Optional flags:
- `--headed` — Show the live Chrome window while checks run.
- `--capture-dir=<path>` — Save PNG frames of the fixture + side panel run for PR GIF demos.
- `BROWSER_BIN=/path/to/browser` — Override auto-detected Chromium-based browser binary.

> Note: Launching Chrome and binding a local `127.0.0.1` port requires running outside a network/process sandbox (`BypassSandbox: true` in sandboxed agent environments).

## What It Evaluates (6 Checks)

1. **God Mode Read-Only Execution:** Loads unpacked `dist/chrome/`, runs God Mode against the local coding-challenge fixture, and confirms `get_page_context` + `extract_data` succeed.
2. **Zero DOM Mutations & Injected Nodes:** A `MutationObserver` (`childList`, `attributes`, `subtree`, `characterData`) on `document.documentElement` records `0` mutations; `#browserpilot-overlay-host`, `[data-browserpilot-id]`, and `[data-browserpilot-ignore]` counts are all `0`.
3. **Zero Synthetic Input / Pointer Events:** Page listeners for `keydown`, `keypress`, `keyup`, `input`, `change`, `mousedown`, `mouseup`, `click`, `pointerdown`, and `pointerup` record `0` events.
4. **Mutating & Tab-Focus Tools Blocked:** Confirms `type_text`, `click_element`, `open_tab`, and `switch_tab` are rejected by `INCOGNITO_TOOLS` (`disabled in God Mode`).
5. **Zero Extension-Triggered Focus / Visibility Shifts:** Confirms `0` `blur`, `focusout`, or `visibilitychange` events fire on the fixture page during the God Mode run, and no extra tabs are opened.
6. **Zero Runtime Exceptions:** Asserts `0` uncaught exceptions across the MV3 service worker, side panel, and fixture page.

## Validation Criteria

Do not open a PR until:
- `node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs` exits `0` with `6/6` checks passed.
