# BrowserPilot — Autonomous Browser Agent (Cross-Browser WebExtension, Manifest V3)

**BrowserPilot** is a model-agnostic autonomous browser agent built into your browser's sidebar (or companion popup window where sidebars aren't supported). It inspects the active tab's DOM and performs multi-step web actions—clicking, typing, selecting options, scrolling, navigating, and extracting structured data—through a tool-calling loop powered by your choice of cloud or local LLM.

Built with zero-dependency vanilla HTML, CSS, and JavaScript (no bundler or external runtime dependencies). Works on **Chrome, Edge, Brave, Arc, Opera, Vivaldi, Firefox, and Safari**.

---

## Demo

![BrowserPilot Demo](assets/browserpilot-demo.gif)

---

## Features

- **Side Panel Chat & Step Trace:** Run prompts against the active tab while watching each tool call execute live in the chat log.
- **Model-Agnostic Runtime:** Works with Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Ollama, LM Studio, or any custom OpenAI-compatible chat completions endpoint.
- **DOM Context Indexing:** Captures the page URL, title, scroll position, visible text preview (up to 4,500 chars), and up to 120 visible interactive elements tagged with `data-browserpilot-id` (`e1`–`e120`).
- **In-Page Operating Overlay:** Displays a blue viewport border, virtual cursor, element highlights, and a bottom HUD with an immediate **Stop** button to abort execution at any time.
- **Human-in-the-Loop CAPTCHA Handling:** Automatically detects visible CAPTCHA/human-verification gates (or attempts to interact with CAPTCHA controls), pauses the agent without trying to solve or bypass them, and lets you complete the check manually before clicking **Resume**.
- **Framework-Friendly Interactions:** Uses native property setters (`setNativeValue`) and dispatches `input`, `change`, and keyboard events so modern web apps (e.g., React/Vue) register updates.
- **Local-First Settings:** Provider configuration and API keys are stored strictly locally in `storage.local` (`browserpilotConfig`).
- **Adaptive Theme:** Automatically switches between light and dark mode based on system `prefers-color-scheme`.

---

## Supported Providers & Defaults

| Provider | Default Model ID | Endpoint / Notes |
| --- | --- | --- |
| **Google Gemini** | `gemini-4-hydrogen` | `generativelanguage.googleapis.com` (`v1beta` `generateContent`) |
| **OpenAI** | `gpt-4.1` | `https://api.openai.com/v1/chat/completions` |
| **Anthropic Claude** | `claude-sonnet-4-20250514` | `https://api.anthropic.com/v1/messages` (direct browser access enabled) |
| **OpenRouter** | `anthropic/claude-sonnet-4` | `https://openrouter.ai/api/v1/chat/completions` |
| **Ollama (Local)** | `qwen2.5:14b` | `http://localhost:11434/v1/chat/completions` |
| **LM Studio (Local)** | `local-model` | `http://localhost:1234/v1/chat/completions` |
| **Custom OpenAI-Compatible** | `custom-model` | Configurable URL (defaults to `http://localhost:8000/v1/chat/completions`) |

---

## Install & Build Across Browsers

### Chrome, Edge, Brave, Arc, Vivaldi, Opera (Direct Load — No Build Required)
1. Clone or unzip this repository to a permanent directory on your machine.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder (or `dist/chrome/`).
4. Click the **BrowserPilot** toolbar icon to open the Side Panel alongside any webpage.

### Build Per-Browser Bundles (Chrome, Firefox, Safari)
Generate target-specific extension bundles (`dist/chrome/`, `dist/firefox/`, `dist/safari/`) with Node.js (zero npm dependencies):
```bash
node scripts/build.mjs
```

### Firefox (109+)
1. Run `node scripts/build.mjs`.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on...** and select `dist/firefox/manifest.json`.
4. Click the **BrowserPilot** toolbar icon (or open via View → Sidebar → BrowserPilot).

### Safari (macOS)
1. Run `node scripts/build.mjs`.
2. Convert the extension bundle with Xcode's converter:
   ```bash
   xcrun safari-web-extension-converter dist/safari
   ```
3. Build and run the generated Xcode project, then enable **BrowserPilot** in **Safari → Settings → Extensions**.
4. Clicking the toolbar icon opens BrowserPilot in a companion window targeting your active browser tab.

---

## Configuration & Local Models

1. Click **Settings** in the BrowserPilot header.
2. Choose a **Provider**, customize the **Model ID** (and **Endpoint URL** if using a local/custom provider), and paste your **API Key** if required.
3. Click **Save Settings**.

### Using Local Models (Ollama / LM Studio)

Local servers must allow requests from browser extension origins (`chrome-extension://*`, `moz-extension://*`, `safari-web-extension://*`):

- **Ollama:** Start Ollama with:
  ```bash
  OLLAMA_ORIGINS="chrome-extension://*,moz-extension://*,safari-web-extension://*" ollama serve
  ```
  *(or `OLLAMA_ORIGINS=*` for broader local access).*
- **LM Studio:** Enable **CORS** in the **Local Server** settings tab and start the server on port `1234`.

---

## How It Works

1. **Panel Runtime (`sidepanel.js`):** Sends your prompt, system instructions, and tool declarations to the configured LLM inside an `AbortController`-managed loop, pausing for human confirmation via **Resume / Cancel** whenever verification is required.
2. **Background Script (`background.js`):** Handles `navigate_tab` directly via `ext.tabs.update`, ensures `content.js` is injected into the active tab, and forwards DOM actions.
3. **Content Script (`content.js`):** Indexes visible elements (excluding CAPTCHA widgets), detects visible verification gates (`humanVerificationRequired`) and blocks CAPTCHA-targeted actions (`humanRequired`), executes DOM actions, renders the operating overlay (`data-browserpilot-ignore="true"`), and sends `BROWSERPILOT_USER_ABORT` if you click **Stop** in the page HUD.

### Human-in-the-Loop Verification (CAPTCHAs)

BrowserPilot **does not solve or bypass CAPTCHAs**. Instead, when it encounters a visible verification widget (such as reCAPTCHA, hCaptcha, Cloudflare Turnstile, or a browser verification challenge) or an action targeting a CAPTCHA control:

1. Execution pauses automatically and displays a **Human Verification Required** banner in the extension panel.
2. Complete the verification directly inside the active browser tab (the operating border uses `pointer-events: none` so your clicks pass through normally).
3. Click **Resume** in the banner to re-inspect the unlocked page and continue the task, or **Cancel** to stop the run.

### Agent Tools

| Tool | Description |
| --- | --- |
| `get_page_context` | Inspects the active tab URL, title, scroll metrics, visible text, and indexed interactive elements (`e1`–`e120`). |
| `click_element` | Scrolls to, highlights, and clicks an element by `agentId` or CSS `selector`. |
| `type_text` | Focuses an input, textarea, or `contenteditable` element by `agentId`, sets its value, and optionally submits with Enter (`pressEnter`). |
| `select_option` | Selects an option inside a `<select>` element by matching option value or text. |
| `scroll_page` | Scrolls `up`, `down`, `top`, `bottom`, or directly to a target `agentId`. |
| `navigate_tab` | Navigates the active browser tab to a specified URL. |
| `extract_data` | Extracts tag names and text from elements matching a CSS `selector` (up to 25 items by default). |

---

## Repository Structure

```text
.
├── manifest.json   # Manifest V3 permissions, side panel, background worker, and content script config
├── background.js   # Service worker routing tool calls, tab navigation, and script injection
├── sidepanel.html  # Side Panel UI layout (header, tab banner, settings, chat log, composer)
├── sidepanel.css   # Light/dark Side Panel styling
├── sidepanel.js    # Autonomous agent loop, provider adapters, and tool schemas
├── content.js      # Injected DOM indexer, action executor, and operating overlay
├── AGENTS.md              # Shared repository guide for AI coding agents
├── assets/
│   └── browserpilot-demo.gif  # Demo recording embedded in README
├── scripts/
│   └── build.mjs          # Zero-dependency builder for Chrome, Firefox, and Safari bundles
└── README.md              # Project documentation
```

---

## Permissions, Privacy & Limitations

- **Permissions (`manifest.json`):**
  - `sidePanel` *(Chrome/Chromium only; omitted in Firefox/Safari builds)* — renders BrowserPilot in the Chrome Side Panel.
  - `activeTab`, `tabs`, `scripting` — reads the active tab title/URL, navigates tabs, and ensures `content.js` is available on the active page.
  - `storage` — persists your provider/model settings and API key locally in `storage.local`.
  - Host permissions (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) — allows direct API calls from the extension UI to cloud and local LLM endpoints.
- **Privacy:** No backend proxy is used. Prompts, page context extracted during a run, and API keys are sent directly from your browser to the LLM provider you configure.
- **Restricted Pages:** Browsers block extensions from scripting internal browser pages (such as `chrome://*`, `edge://*`, `about:*`, or extension stores).

---

## Development & Debugging

- **Apply changes:** Click **Reload** on the extension card in `chrome://extensions`, and refresh any already-open webpage tabs so the updated `content.js` loads.
- **Inspect logs:**
  - **Side Panel (UI & LLM network requests):** Right-click inside the Side Panel → **Inspect**.
  - **Background Service Worker:** Click **service worker** on the extension card in `chrome://extensions`.
  - **Content Script (DOM actions):** Open DevTools on the active webpage tab.

---

## License

This project is licensed under the [MIT License](LICENSE) — free for anyone to use, modify, and distribute.
