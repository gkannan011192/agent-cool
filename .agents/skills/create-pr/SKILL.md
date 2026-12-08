---
name: create-pr
description: >-
  Workflow for opening GitHub Pull Requests in BrowserPilot using
  .github/PULL_REQUEST_TEMPLATE.md. Use this skill whenever creating or
  updating a PR so every PR includes a clear description, motivation, a .gif
  demo for each change, and verified local testing evidence.
---

# BrowserPilot Create-PR Skill

Use this workflow whenever creating a Pull Request in this repository so every PR strictly follows [.github/PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md).

## 1. Verify Branch & Scope

1. Confirm you are **not** on `main`:
   ```bash
   git status -sb
   git log --oneline main..HEAD
   ```
   If still on `main`, create a descriptive branch first (e.g., `feature/<name>`, `fix/<name>`, or `chore/<name>`).
2. Inspect the diff (`git diff main...HEAD`) and list every distinct change that needs its own `.gif` demo.
3. Ensure `dist/` and temporary/scratch files are **not** staged.

## 2. Capture a GIF Demo for Each Change

Every change in the PR must have a corresponding `.gif` saved under `docs/demos/<feature>/`:

- **From PNG frames (e.g., captured via CDP `Page.captureScreenshot`):**
  ```bash
  ffmpeg -y -framerate 2 -i frame-%02d.png \
    -vf "scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" \
    docs/demos/<feature>/<change-name>.gif
  ```
- **From a screen recording (`.mov` / `.mp4`):**
  ```bash
  ffmpeg -y -i recording.mov \
    -vf "fps=10,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" \
    docs/demos/<feature>/<change-name>.gif
  ```
- Keep each GIF concise, readable, and lightweight (target `< 2 MB` per GIF).
- Verify each `.gif` starts with a valid `GIF89a` header and is staged on the PR branch.

## 3. Run Required Testing Evidence

Before opening the PR, run the `local-testing` and `god-mode-isolation-testing` verification suites on the exact final diff and record exact pass counts:

```bash
node .agents/skills/local-testing/scripts/verify-extension.mjs
node .agents/skills/god-mode-isolation-testing/scripts/verify-god-mode-isolation.mjs
node .agents/skills/local-testing/scripts/live-browser-test.mjs
```

- `verify-extension.mjs` and `verify-god-mode-isolation.mjs` are **required to pass on every PR** to ensure God Mode maintains zero DOM mutations, zero synthetic input events, and zero extension-triggered focus/tab shifts.
- For doc/template-only PRs that do not modify extension runtime code, run `verify-extension.mjs` and `verify-god-mode-isolation.mjs`, and note why `live-browser-test.mjs` was unchanged or skipped.
- Explicitly note any untested targets (e.g., Firefox, Safari, live cloud LLM endpoints).

## 4. Fill Out `.github/PULL_REQUEST_TEMPLATE.md`

1. Read [.github/PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md) verbatim and preserve its headings and checklist structure.
2. Fill in every section completely (remove HTML placeholder comments):
   - **Description:** Concise bullet list of what changed and which files/tools were added or updated.
   - **Why This Change Is Needed:** Concrete problem solved or user/developer motivation.
   - **Visual Demos (GIF Required for Each Change):** One `### Change N: <Name>` subsection per change. Embed each committed GIF with its pushed raw GitHub URL so it renders inline on GitHub:
     ```markdown
     ![Change 1 demo](https://raw.githubusercontent.com/<owner>/<repo>/<branch>/docs/demos/<feature>/<change-1>.gif)
     ```
   - **Testing Evidence:** Check off only commands actually executed, with exact pass counts (e.g., `7/7`, `9/9`).
   - **Checklist:** Check off every verified item (including confirming every change has a `.gif` demo).

## 5. Push Branch & Open the Pull Request

1. Stage intended files (including `docs/demos/<feature>/*.gif`), commit cleanly, and push:
   ```bash
   git push -u origin <branch>
   ```
2. Write the filled PR body to a temporary file (outside the repo, e.g. `/tmp/pr-body.md`) and open the PR against `main`:
   ```bash
   gh pr create --base main --head <branch> --title "<Concise PR title>" --body-file /tmp/pr-body.md
   ```
3. Return the Pull Request URL, branch name, commit SHA, and summary of attached GIFs + testing evidence.
