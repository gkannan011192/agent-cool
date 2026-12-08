## Description

<!-- Summarize what this pull request changes. List key files, tools, or behaviors added, updated, or removed. -->

- 

## Why This Change Is Needed

<!-- Explain the problem being solved, user impact, or motivation behind this change. Link any related issue(s) if applicable. -->

- 

## Visual Demos (GIF Required for Each Change)

> **Requirement:** Include a short `.gif` demonstrating **each** change introduced in this PR. Save GIFs under `docs/demos/<feature>/` (or attach directly to the PR) and embed each one below.

### Change 1: `<Change Name>`
<!-- Replace with the GIF demonstrating this change -->
![Change 1 demo](docs/demos/<feature>/<change-1>.gif)

<!-- Duplicate this subsection for each additional change in the PR -->
### Change 2: `<Change Name>`
![Change 2 demo](docs/demos/<feature>/<change-2>.gif)

## Testing Evidence

- [ ] `node .agents/skills/local-testing/scripts/verify-extension.mjs` passed (`__/13`)
- [ ] `node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs` passed (`__/6`) _(required for every PR)_
- [ ] `node .agents/skills/local-testing/scripts/live-browser-test.mjs` passed (`__/__`)
- [ ] Added/updated tests covering the new or changed behavior
- [ ] Tested manually in browser(s): Chrome / Firefox / Safari _(note any untested targets)_

## Checklist

- [ ] Zero-dependency vanilla JS/HTML/CSS and cross-browser MV3 (`globalThis.browser ?? globalThis.chrome`) preserved
- [ ] CAPTCHA / HITL safety guardrails preserved (never weakened or bypassed)
- [ ] Documentation (`README.md`, `AGENTS.md`, skills) updated to match changes
- [ ] Each change in this PR has a corresponding `.gif` demo attached above
