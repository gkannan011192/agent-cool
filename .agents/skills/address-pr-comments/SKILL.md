---
name: address-pr-comments
description: >-
  Workflow for automatically triaging, debating, implementing, locally testing,
  and replying to GitHub Pull Request review comments in BrowserPilot. Use this
  skill whenever asked to address, resolve, or respond to PR review feedback.
---

# BrowserPilot Address-PR-Comments Skill

Use this workflow to handle GitHub Pull Request review comments rigorously and transparently. Treat **every review comment thread as an independent unit of analysis**, verify every claim against the real codebase before changing code, validate all accepted changes with `local-testing`, push updates, refresh the PR description if needed, and reply with concrete evidence directly in each thread.

---

## 1. Fetch & Inventory PR Comment Threads Independently

1. Identify the target PR (from the user's URL/number or the current branch via `gh pr view --json number,headRefName,baseRefName,url,body`).
2. Check out the PR branch cleanly (never work directly on `main`) and inspect the current PR diff (`git diff <base>...HEAD`).
3. Fetch **all** unresolved inline review threads and top-level review/issue comments:
   - Inline review threads (GraphQL, preserves thread IDs and `isResolved` state):
     ```bash
     gh api graphql -f query='
       query($owner: String!, $repo: String!, $pr: Int!) {
         repository(owner: $owner, name: $repo) {
           pullRequest(number: $pr) {
             reviewThreads(first: 100) {
               nodes {
                 id
                 isResolved
                 path
                 line
                 comments(first: 20) {
                   nodes { databaseId author { login } body url }
                 }
               }
             }
           }
         }
       }' -F owner=<owner> -F repo=<repo> -F pr=<number>
     ```
   - Top-level PR reviews / issue comments (if any contain actionable feedback):
     ```bash
     gh pr view <number> --json reviews,comments
     ```
4. Build an explicit inventory treating **each unresolved comment thread independently** (1 thread = 1 independent decision item). Do not skip threads or merge unrelated threads into a single blanket decision.

---

## 2. Critically Evaluate & Debate Every Comment Thread

**Never take any review suggestion for granted.** For each thread independently:

1. Read the full surrounding code at `path:line`, trace the real runtime execution path (including cross-file interactions across `sidepanel.js`, `background.js`, `content.js`, `manifest.json`, `scripts/build.mjs`), and check `AGENTS.md` guardrails.
2. Debate the comment from both sides:
   - **Pro (Why it might be valid):** Does it uncover a genuine bug, edge case, MV3/cross-browser issue, security/CAPTCHA/HITL guardrail gap, race condition, or maintainability flaw?
   - **Con (Why it might be inaccurate or unneeded):** Is the reviewer misreading the code, proposing something incompatible with MV3/Firefox/Safari or zero-dependency vanilla JS, duplicating an existing safeguard, or suggesting an out-of-scope refactor?
3. Assign a clear verdict to each thread:
   - **`ACCEPT`** — Accurate and needed; implement the fix + valid unit tests.
   - **`PARTIAL`** — Core concern is valid, but the suggested implementation needs adjustment (e.g., safer or cross-browser alternative); implement the right fix + valid UTs and explain the nuance.
   - **`DECLINE`** — Inaccurate, already handled, or harmful/unnecessary; do **not** change code—prepare a concise, respectful reply backed by concrete evidence (`file:line`, runtime behavior, spec/guardrail reference, or test output).

---

## 3. Implement Accepted Changes & Valid Unit Tests

For every `ACCEPT` or `PARTIAL` thread:

1. Implement the minimal, accurate fix on the PR branch while preserving all `AGENTS.md` conventions (zero dependencies, cross-browser `ext`, MV3 CSP compliance, tool schema parity across Gemini/Anthropic/OpenAI-compatible, and all CAPTCHA/multi-tab guardrails).
2. **Add or update valid unit tests (UTs)** covering the exact bug, edge case, or behavior raised by the comment:
   - Add VM/unit assertions in `.agents/skills/local-testing/scripts/verify-extension.mjs`.
   - Add or update live Chrome E2E assertions in `.agents/skills/local-testing/scripts/live-browser-test.mjs` whenever DOM, overlay, messaging, or UI behavior is affected.
3. If extension runtime files changed, run `node scripts/build.mjs` to verify `dist/chrome/`, `dist/firefox/`, and `dist/safari/` build cleanly (keep `dist/` and scratch files unstaged per repo conventions).
4. Keep track of which files, line numbers, and tests correspond to each thread so every reply can cite exact evidence.

*(If every single thread was `DECLINE`, skip code edits and proceed directly to replying with evidence in Step 6.)*

---

## 4. Validate Locally with `local-testing`

Before committing or pushing any code changes, follow `.agents/skills/local-testing/SKILL.md` and run both verification suites on the exact final diff:

```bash
node .agents/skills/local-testing/scripts/verify-extension.mjs
node .agents/skills/local-testing/scripts/live-browser-test.mjs
```

- Confirm **all** checks pass with zero unexpected uncaught exceptions and record exact pass counts (e.g., `9/9`, `12/12`).
- If a fix materially changed visible UI behavior, update or add the corresponding `.gif` demo under `docs/demos/` per `.agents/skills/create-pr/SKILL.md`.
- Note any targets not tested locally (e.g., Firefox, Safari, live cloud LLM endpoints).

---

## 5. Commit, Push & Update PR Description When Needed

1. Review `git status --short` and `git diff` to ensure only intended changes (and no temporary/scratch files or `dist/` artifacts) are included.
2. Commit cleanly on the PR branch with a descriptive commit message (prefer incremental commits over force-pushing so reviewers can easily inspect what changed since their review):
   ```bash
   git add <intended-files>
   git commit -m "Address PR review comments: <short summary>"
   git push
   ```
3. Record the pushed commit SHA (`git rev-parse --short HEAD`).
4. **Update the PR description if needed:** Check the current PR body against `.github/PULL_REQUEST_TEMPLATE.md`. Update it via `gh pr edit <number> --body-file /tmp/pr-body.md` whenever:
   - Behavior, files changed, or design details changed meaningfully,
   - Test pass counts or new test suites changed under **Testing Evidence**, or
   - A visual `.gif` demo was added or refreshed.

---

## 6. Reply with Evidence in Every Comment Thread

Reply **directly inside each independent thread** so reviewers have clear, self-contained evidence for every point:

- **Inline review thread reply** (replying to the thread's root comment `databaseId`):
  ```bash
  gh api repos/<owner>/<repo>/pulls/<number>/comments/<comment_database_id>/replies \
    -f body="<evidence-backed reply>"
  ```
- **Top-level PR comment reply** (only for non-inline review/issue comments):
  ```bash
  gh pr comment <number> --body "<evidence-backed reply>"
  ```

### Reply Standards
- **For `ACCEPT` / `PARTIAL` threads:**
  - State what was changed and why (noting any adjustment for `PARTIAL`).
  - Cite the pushed commit SHA, exact `file:line` references, the new/updated unit/E2E test name(s), and exact `local-testing` pass counts.
- **For `DECLINE` threads:**
  - Be concise, objective, and respectful.
  - Cite exact `file:line` references, trace the actual runtime/browser behavior or `AGENTS.md` constraint, and include concrete verification evidence (e.g., existing test or spec behavior) showing why no code change is needed.
- Do **not** auto-resolve review threads unless the user explicitly asks—leave resolution to the reviewer.

---

## 7. Final Report to the User

Finish with a concise summary table listing every thread processed:

| Thread | Location | Verdict | Action / Commit | Reply |
|---|---|---|---|---|
| `#1` | `path:line` | `ACCEPT` / `PARTIAL` / `DECLINE` | Commit SHA + UT added (or reason declined) | Link to reply |

Include the PR URL, whether the PR description was updated, and exact `local-testing` pass counts.
