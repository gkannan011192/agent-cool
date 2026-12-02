---
name: code-review
description: >-
  Structured code review workflow for BrowserPilot (browseragent) changes. Use
  this skill whenever reviewing diffs, pull requests, commits, or newly added
  features in this repository across operability, accuracy, broken features,
  efficiency, documentation, and testing evidence.
---

# BrowserPilot Code Review Skill

Perform a rigorous, code-verified review of changes in BrowserPilot across six required pillars: **Operability**, **Accuracy**, **Broken Features / Regressions**, **Efficiency**, **Documentation**, and **Testing Evidence**.

Do **not** modify repository files during a review unless explicitly asked to fix issues afterward.

## 1. Establish Review Scope

1. Inspect what changed before forming opinions:
   - Uncommitted work: `git status --short && git diff`
   - Branch/PR or commit range: `git log --oneline <base>..HEAD` and `git diff <base>..HEAD`
2. Read the surrounding context in every modified file—and inspect cross-file counterparts whenever a change touches tool schemas, message types, manifest fields, or build targets (`sidepanel.js` ↔ `background.js` ↔ `content.js` ↔ `manifest.json` ↔ `scripts/build.mjs` ↔ `README.md` / `AGENTS.md`).

## 2. Evaluate All Six Review Pillars

Load [references/review-checklist.md](./references/review-checklist.md) for the detailed BrowserPilot-specific criteria, and inspect the change against every pillar:

1. **Operability** — Cross-browser MV3 behavior (Chrome, Firefox 109+, Safari), service worker / non-persistent background lifecycle, tab pinning, overlay cleanup on stop/panel-close, restricted pages (`chrome://`, `about:`), actionable errors, and DevTools debuggability.
2. **Accuracy** — Functional correctness, exact tool/message protocol contracts, LLM adapter payload/response handling (Gemini, Anthropic, OpenAI-compatible), URL validation, DOM/Shadow DOM semantics, secret handling, and CAPTCHA/HITL guardrails (never weakened or bypassed).
3. **Broken Features & Regressions** — Verify existing capabilities still work end-to-end: all declared `TOOLS`, settings migration & per-provider key isolation, multi-turn history, abort/Stop buttons, HITL pause/resume/cancel, and `dist/{chrome,firefox,safari}` builds + icons.
4. **Efficiency** — Bound LLM context/token growth (DOM element caps, text truncation, bounded history), guard against runaway agent loops (`MAX_STEPS`, consecutive-failure breakers), avoid fixed sleeps when event-driven waits apply, prevent listener/timer/DOM leaks, and avoid unnecessary background/DOM churn.
5. **Documentation** — Confirm [README.md](../../../README.md), [AGENTS.md](../../../AGENTS.md), manifest descriptions/titles, and tool descriptions accurately reflect any added, changed, or removed tools, permissions, settings, or build/testing steps.
6. **Testing Evidence** — Verify concrete proof that the changes work:
   - Run (or inspect fresh output from) the automated checks in the `local-testing` skill:
     - `node .agents/skills/local-testing/scripts/verify-extension.mjs`
     - `node .agents/skills/local-testing/scripts/live-browser-test.mjs`
   - Check whether new features or bug fixes added targeted automated assertions (unit/VM or live Chrome fixture coverage), not just happy-path manual claims.
   - Explicitly flag missing evidence (e.g., untested edge cases, stale `dist/` builds, or unverified Firefox/Safari/live-LLM behavior).

## 3. Verify Every Finding (Zero False Positives)

Before reporting any issue:
- Confirm exact `file:line` references directly against the current file contents.
- Trace the real runtime execution path (including cross-file message passing and Chrome/Firefox/Safari MV3 semantics) to rule out false positives.
- Deduplicate overlapping findings into a single root-cause item.

## 4. Required Review Output Format

Present the review using this exact structure:

```markdown
## Verdict: <APPROVE | APPROVE WITH NOTES | REQUEST CHANGES>

### 6-Pillar Scorecard
| Pillar | Status | Summary |
|---|---|---|
| Operability | Pass / Concerns / Fail | 1-line assessment |
| Accuracy | Pass / Concerns / Fail | 1-line assessment |
| Broken Features | Pass / Concerns / Fail | 1-line assessment |
| Efficiency | Pass / Concerns / Fail | 1-line assessment |
| Documentation | Pass / Concerns / Fail | 1-line assessment |
| Testing Evidence | Pass / Concerns / Fail | 1-line assessment |

### Findings
Group strictly by severity (`Critical`, `High`, `Medium`, `Low`). Omit empty sections.
For each finding include:
- **Title** `[Pillar]` — `file:line`
  - **Impact:** Concrete runtime failure, security risk, regression, or inefficiency.
  - **Fix:** Specific, minimal fix direction.

### Testing Evidence Audit
- Commands / suites verified (with exact pass/fail counts)
- Coverage gaps or required manual checks (e.g., Firefox/Safari/live cloud LLM)
```

### Verdict Rules
- **REQUEST CHANGES:** Any `Critical` or `High` issue, any broken existing feature, any weakened CAPTCHA/security guardrail, or failing/missing baseline verification.
- **APPROVE WITH NOTES:** No `Critical`/`High` issues, baseline tests pass, only `Medium`/`Low` improvements or documented manual browser checks remain.
- **APPROVE:** All 6 pillars pass with strong testing evidence and no blocking findings.

### Posting Inline PR Review Comments
When posting individual review comments directly on a GitHub PR, format each comment using [.github/PR_COMMENT_TEMPLATE.md](../../../.github/PR_COMMENT_TEMPLATE.md) (Severity, Category, Description/Impact, and Suggested Fix).
