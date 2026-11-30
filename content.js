// BrowserPilot Content Script — DOM Indexer & Autonomous Action Executor
(() => {
  if (window.__browserpilotLoaded) return;
  window.__browserpilotLoaded = true;

  const ext = globalThis.browser ?? globalThis.chrome;

  const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    'input',
    'select',
    'textarea',
    '[role="button"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[contenteditable="true"]'
  ].join(',');

  function cleanText(raw, maxLen = 120) {
    if (!raw) return '';
    const collapsed = String(raw).replace(/\s+/g, ' ').trim();
    return collapsed.length > maxLen ? collapsed.slice(0, maxLen) + '...' : collapsed;
  }

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setOperatingOverlay(active, actionText) {
    let frame = document.getElementById('browserpilot-operating-frame');
    let hud = document.getElementById('browserpilot-operating-hud');
    let cursor = document.getElementById('browserpilot-virtual-cursor');

    if (!active) {
      if (frame) frame.remove();
      if (hud) hud.remove();
      if (cursor) cursor.remove();
      return;
    }

    if (!frame) {
      frame = document.createElement('div');
      frame.id = 'browserpilot-operating-frame';
      frame.setAttribute('data-browserpilot-ignore', 'true');
      Object.assign(frame.style, {
        position: 'fixed',
        inset: '0',
        pointerEvents: 'none',
        zIndex: '2147483645',
        boxShadow: 'inset 0 0 0 3px rgba(37, 99, 235, 0.88), inset 0 0 24px rgba(37, 99, 235, 0.18)',
      });
      document.documentElement.appendChild(frame);
    }

    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'browserpilot-operating-hud';
      hud.setAttribute('data-browserpilot-ignore', 'true');
      Object.assign(hud.style, {
        position: 'fixed',
        bottom: '16px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 14px',
        backgroundColor: 'rgba(15, 23, 42, 0.95)',
        color: '#F8FAFC',
        border: '1px solid rgba(51, 65, 85, 0.9)',
        borderRadius: '8px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '12px',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)',
      });

      const textSpan = document.createElement('span');
      textSpan.id = 'browserpilot-hud-text';
      textSpan.style.fontWeight = '600';

      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.textContent = 'Stop';
      Object.assign(stopBtn.style, {
        backgroundColor: '#DC2626',
        color: '#FFFFFF',
        border: 'none',
        borderRadius: '5px',
        padding: '4px 10px',
        fontSize: '11px',
        fontWeight: '600',
        cursor: 'pointer',
      });
      stopBtn.addEventListener('click', () => {
        Promise.resolve(ext.runtime.sendMessage({ type: 'BROWSERPILOT_USER_ABORT' })).catch(() => {});
        setOperatingOverlay(false, '');
      });

      hud.appendChild(textSpan);
      hud.appendChild(stopBtn);
      document.documentElement.appendChild(hud);
    }

    const hudText = document.getElementById('browserpilot-hud-text');
    if (hudText) {
      hudText.textContent = 'BrowserPilot is operating on this tab' + (actionText ? ' · ' + actionText : '');
    }
  }

  function moveVirtualCursor(el, label) {
    let cursor = document.getElementById('browserpilot-virtual-cursor');
    if (!cursor) {
      cursor = document.createElement('div');
      cursor.id = 'browserpilot-virtual-cursor';
      cursor.setAttribute('data-browserpilot-ignore', 'true');
      Object.assign(cursor.style, {
        position: 'fixed',
        top: '0px',
        left: '0px',
        zIndex: '2147483647',
        pointerEvents: 'none',
        transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
      });
      const pointer = document.createElement('div');
      Object.assign(pointer.style, {
        width: '12px',
        height: '12px',
        borderRadius: '9999px',
        backgroundColor: '#2563EB',
        border: '2px solid #FFFFFF',
        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
      });
      const caption = document.createElement('div');
      caption.id = 'browserpilot-cursor-caption';
      Object.assign(caption.style, {
        marginTop: '4px',
        marginLeft: '8px',
        backgroundColor: '#0F172A',
        color: '#FFFFFF',
        fontSize: '11px',
        fontFamily: 'system-ui, sans-serif',
        padding: '2px 6px',
        borderRadius: '4px',
        whiteSpace: 'nowrap',
      });
      cursor.appendChild(pointer);
      cursor.appendChild(caption);
      document.documentElement.appendChild(cursor);
    }

    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width * 0.5);
    const y = Math.round(rect.top + rect.height * 0.5);
    cursor.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';
    const cap = document.getElementById('browserpilot-cursor-caption');
    if (cap) cap.textContent = label;
  }

  function showHighlight(el, label) {
    const existing = document.getElementById('browserpilot-highlight-overlay');
    if (existing) existing.remove();
    moveVirtualCursor(el, label);

    const rect = el.getBoundingClientRect();
    const overlay = document.createElement('div');
    overlay.id = 'browserpilot-highlight-overlay';
    Object.assign(overlay.style, {
      position: 'fixed',
      top: rect.top - 3 + 'px',
      left: rect.left - 3 + 'px',
      width: rect.width + 6 + 'px',
      height: rect.height + 6 + 'px',
      border: '2px solid #2563EB',
      borderRadius: '6px',
      backgroundColor: 'rgba(37, 99, 235, 0.08)',
      pointerEvents: 'none',
      zIndex: '2147483646',
      transition: 'opacity 150ms ease',
    });

    const tag = document.createElement('div');
    tag.textContent = label;
    Object.assign(tag.style, {
      position: 'absolute',
      top: '-22px',
      left: '0px',
      backgroundColor: '#2563EB',
      color: '#FFFFFF',
      fontSize: '11px',
      fontFamily: 'system-ui, sans-serif',
      fontWeight: '600',
      padding: '2px 6px',
      borderRadius: '4px',
      whiteSpace: 'nowrap',
    });
    overlay.appendChild(tag);
    document.documentElement.appendChild(overlay);
    setTimeout(() => overlay.remove(), 1400);
  }

  const CAPTCHA_WIDGET_SELECTORS = [
    'iframe[src*="recaptcha"]',
    'iframe[src*="hcaptcha.com"]',
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[src*="turnstile"]',
    'iframe[src*="arkoselabs"]',
    'iframe[src*="funcaptcha"]',
    '.g-recaptcha',
    '.h-captcha',
    '.cf-turnstile',
    '[data-sitekey]',
  ].join(',');

  const CAPTCHA_PATTERN = /\b(re|h)?captcha\b|turnstile|arkose|funcaptcha/i;

  function detectHumanVerification() {
    const widgetNodes = Array.from(document.querySelectorAll(CAPTCHA_WIDGET_SELECTORS));
    for (const node of widgetNodes) {
      if (node.closest('.grecaptcha-badge')) continue;
      const src = node.getAttribute('src') || '';
      if (/size=invisible/i.test(src)) continue;
      if (!isVisible(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width >= 24 && rect.height >= 24) {
        return {
          detected: true,
          reason: 'A CAPTCHA or human-verification widget is visible on this page.',
        };
      }
    }

    const title = cleanText(document.title, 160);
    if (/^(just a moment\.\.\.|attention required!?|security check|verify you are human|human verification)/i.test(title)) {
      return {
        detected: true,
        reason: 'Browser verification challenge page detected ("' + title + '").',
      };
    }

    const bodyText = cleanText(document.body?.innerText || '', 2600);
    if (
      bodyText.length < 2500 &&
      /\b(verify you are human|complete the captcha|i am not a robot|i'm not a robot|checking your browser before accessing)\b/i.test(
        bodyText
      )
    ) {
      return {
        detected: true,
        reason: 'Human verification prompt detected on this page.',
      };
    }

    return { detected: false };
  }

  function isCaptchaElement(el, args) {
    if (args?.selector && CAPTCHA_PATTERN.test(String(args.selector))) return true;
    if (!el) return false;
    if (el.closest('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]')) return true;

    const attrs = [
      el.id,
      el.getAttribute('name'),
      typeof el.className === 'string' ? el.className : '',
      el.getAttribute('aria-label'),
      el.getAttribute('placeholder'),
      el.getAttribute('src'),
      el.getAttribute('title'),
    ]
      .filter(Boolean)
      .join(' ');

    return CAPTCHA_PATTERN.test(attrs);
  }

  function capturePageContext(includeText = true) {
    const verification = detectHumanVerification();
    const nodes = Array.from(document.querySelectorAll(INTERACTIVE_SELECTOR));
    const elements = [];
    let counter = 1;

    for (const node of nodes) {
      if (node.closest('[data-browserpilot-ignore="true"]')) continue;
      if (!isVisible(node)) continue;
      if (isCaptchaElement(node)) continue;
      const id = 'e' + counter++;
      node.setAttribute('data-browserpilot-id', id);
      const tag = node.tagName.toLowerCase();
      const item = {
        id,
        tag,
        text: cleanText(node.innerText || node.textContent),
      };

      const role = node.getAttribute('role');
      if (role) item.role = role;
      const ariaLabel = node.getAttribute('aria-label');
      if (ariaLabel) item.ariaLabel = cleanText(ariaLabel);
      const name = node.getAttribute('name');
      if (name) item.name = name;

      if (tag === 'input' || tag === 'textarea') {
        item.type = node.type || 'text';
        if (node.placeholder) item.placeholder = cleanText(node.placeholder);
        if (node.type === 'checkbox' || node.type === 'radio') {
          item.checked = node.checked;
        } else {
          item.value = node.value;
        }
        item.disabled = node.disabled;
      } else if (tag === 'select') {
        item.value = node.value;
        item.options = Array.from(node.options).map((o) => o.text.trim());
      } else if (tag === 'a') {
        item.href = node.getAttribute('href');
      }

      elements.push(item);
      if (elements.length >= 120) break;
    }

    const textPreview = includeText
      ? cleanText(document.body?.innerText || '', 4500)
      : '';

    return {
      ok: true,
      url: window.location.href,
      title: document.title,
      scroll: {
        y: Math.round(window.scrollY),
        height: Math.round(document.documentElement.scrollHeight),
        viewportHeight: Math.round(window.innerHeight),
      },
      elementCount: elements.length,
      elements,
      ...(verification.detected
        ? {
            humanVerificationRequired: true,
            humanVerificationReason: verification.reason,
          }
        : {}),
      ...(includeText ? { textPreview } : {}),
    };
  }

  function findEl(agentId, selector) {
    if (agentId) {
      const cleanId = String(agentId).replace(/^\[|\]$/g, '').trim();
      const byId = document.querySelector('[data-browserpilot-id="' + CSS.escape(cleanId) + '"]');
      if (byId) return byId;
    }
    if (selector) {
      try {
        return document.querySelector(selector);
      } catch {
        return null;
      }
    }
    return null;
  }

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  async function executeAction(toolName, args) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    switch (toolName) {
      case 'get_page_context':
        return capturePageContext(args.includeText !== false);

      case 'click_element': {
        const el = findEl(args.agentId, args.selector);
        if (!el) {
          if (isCaptchaElement(null, args)) {
            return {
              ok: false,
              humanRequired: true,
              reason: 'CAPTCHA or anti-bot target blocked. Complete verification manually.',
            };
          }
          return { ok: false, error: 'Element not found. Call get_page_context to refresh.' };
        }
        if (isCaptchaElement(el, args)) {
          return {
            ok: false,
            humanRequired: true,
            reason: 'CAPTCHA or anti-bot element detected. Complete verification manually.',
          };
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(120);
        showHighlight(el, 'Click ' + (args.agentId || 'target'));
        el.focus();
        el.click();
        await sleep(160);
        return { ok: true, clicked: args.agentId || args.selector, text: cleanText(el.innerText, 80) };
      }

      case 'type_text': {
        const el = findEl(args.agentId);
        if (!el) return { ok: false, error: 'Input element not found.' };
        if (isCaptchaElement(el, args)) {
          return {
            ok: false,
            humanRequired: true,
            reason: 'CAPTCHA input detected. Complete verification manually.',
          };
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await sleep(90);
        showHighlight(el, 'Type');
        el.focus();
        const val = args.append ? (el.value || '') + String(args.text ?? '') : String(args.text ?? '');
        if (el.isContentEditable) {
          el.textContent = val;
          el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        } else {
          setNativeValue(el, val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (args.pressEnter) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
          const form = el.closest('form');
          if (form) form.requestSubmit ? form.requestSubmit() : form.submit();
        }
        await sleep(140);
        return { ok: true, agentId: args.agentId, value: val };
      }

      case 'select_option': {
        const el = findEl(args.agentId);
        if (!el || el.tagName !== 'SELECT') return { ok: false, error: 'Select element not found.' };
        if (isCaptchaElement(el, args)) {
          return {
            ok: false,
            humanRequired: true,
            reason: 'CAPTCHA verification control detected. Complete verification manually.',
          };
        }
        const targetVal = String(args.value || '').toLowerCase();
        const match = Array.from(el.options).find(
          (o) => o.value.toLowerCase() === targetVal || o.text.trim().toLowerCase() === targetVal
        );
        if (!match) return { ok: false, error: 'Option not found in select.' };
        showHighlight(el, 'Select');
        setNativeValue(el, match.value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, selected: match.text };
      }

      case 'scroll_page': {
        if (args.agentId) {
          const el = findEl(args.agentId);
          if (!el) return { ok: false, error: 'Element not found.' };
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return { ok: true, scrolledTo: args.agentId };
        }
        const amt = Number(args.amount) || 420;
        if (args.direction === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (args.direction === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        else if (args.direction === 'up') window.scrollBy({ top: -amt, behavior: 'smooth' });
        else window.scrollBy({ top: amt, behavior: 'smooth' });
        await sleep(220);
        return { ok: true, scrollY: Math.round(window.scrollY) };
      }

      case 'extract_data': {
        const matches = Array.from(document.querySelectorAll(String(args.selector || '*'))).slice(0, Number(args.limit) || 25);
        return {
          ok: true,
          count: matches.length,
          items: matches.map((m) => ({
            tag: m.tagName.toLowerCase(),
            text: cleanText(m.innerText || m.textContent, 240),
          })),
        };
      }

      case 'wait_briefly': {
        const ms = Math.min(Math.max(Number(args.ms) || 500, 100), 2000);
        await sleep(ms);
        return { ok: true, waitedMs: ms };
      }

      default:
        return { ok: false, error: 'Unsupported tool: ' + toolName };
    }
  }

  ext.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'BROWSERPILOT_PING') {
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === 'BROWSERPILOT_OPERATING_UI') {
      setOperatingOverlay(Boolean(msg.active), msg.actionText || '');
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === 'BROWSERPILOT_DOM_ACTION') {
      setOperatingOverlay(true, msg.toolName);
      executeAction(msg.toolName, msg.args || {})
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'DOM action failed.' }));
      return true;
    }
  });
})();
