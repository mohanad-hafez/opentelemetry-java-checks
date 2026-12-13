---
name: Runtime review iteration original v13
if: github.repository == 'mohanad-hafez/runtime2-checks' && github.event_name == 'workflow_dispatch'
concurrency:
  group: integrated-runtime2-source-pair
  cancel-in-progress: false
description: "Iterate on an existing PR based on review feedback — apply fixes and push updates"

permissions:
  contents: read
  issues: read
  pull-requests: read
  copilot-requests: write

network:
  allowed:
    - defaults
    - dotnet
    - github

tools:
  bash:
    - ":*"
  edit:
  github:
    mode: remote
    toolsets: [default, search]
    allowed-repos: ["dotnet/runtime", "mohanad-hafez/runtime2-checks"]
    min-integrity: approved
  web-fetch:

checkout:
  ref: 36c9011af863c85280003b6f5327fcd137f7c8d2
  fetch-depth: 0

safe-outputs:
  create-pull-request:
    base-branch: integration-runtime2-base-20261209-v1
    max: 1
    excluded-files: [".agentic/**"]
    draft: false
    labels: [ai:agent-fix, ai:iteration]
    github-token-for-extra-empty-commit: ${{ secrets.GH_AW_CI_TRIGGER_TOKEN }}
  add-comment:
    max: 10
  add-labels:
    max: 10
    target: "*"
  noop:
    report-as-issue: false

on:
  push:
    branches: [integration-runtime2-source-20261209-v13]
  workflow_dispatch:
    inputs:
      pr_number:
        description: 'PR number to iterate on'
        required: true
        type: number
      fix_instructions:
        description: 'Review feedback to address (from aggregator synthesis)'
        required: true
        type: string
      upstream_repo:
        description: 'Upstream repo (default: dotnet/runtime)'
        required: false
        type: string
        default: 'dotnet/runtime'

engine:
  id: copilot
  copilot-sdk: true
  harness:
    use: runtime2_integration_harness.cjs
    max-retries: 0
  env:
    COPILOT_GITHUB_TOKEN: ${{ github.token }}
    GH_AW_RUNTIME2_ARM: original
  model: gpt-6-luna
  max-continuations: 3

pre-agent-steps:
  - name: Stage hash-bound runtime setup controller part 1 of 2
    uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
    with:
      script: |
        const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
        assert.equal(context.repo.owner,'mohanad-hafez');assert.equal(context.repo.repo,'runtime2-checks');
        const root=path.join(process.env.RUNNER_TEMP,'gh-aw','actions');
        const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
        assert.equal(digest(fs.readFileSync(path.join(root,'copilot_harness.cjs'))),'d2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6');
        const files=JSON.parse(require('zlib').gunzipSync(Buffer.from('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','base64')).toString('utf8'));
        for(const file of files){const bytes=Buffer.from(file.base64,'base64');assert.equal(digest(bytes),file.sha256);const target=path.join(root,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});}
  - name: Stage hash-bound runtime setup controller part 2 of 2
    uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
    with:
      script: |
        const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
        assert.equal(context.repo.owner,'mohanad-hafez');assert.equal(context.repo.repo,'runtime2-checks');
        const root=path.join(process.env.RUNNER_TEMP,'gh-aw','actions');
        const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
        assert.equal(digest(fs.readFileSync(path.join(root,'copilot_harness.cjs'))),'d2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6');
        const files=JSON.parse(require('zlib').gunzipSync(Buffer.from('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','base64')).toString('utf8'));
        for(const file of files){const bytes=Buffer.from(file.base64,'base64');assert.equal(digest(bytes),file.sha256);const target=path.join(root,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});}
        assert.equal(process.platform,'linux');fs.writeFileSync(path.join(root,'runtime2-integration','SANDBOX-ORIGIN.json'),JSON.stringify({host_network_namespace:fs.readlinkSync('/proc/self/ns/net')}),{flag:'wx'});

post-steps:
  - name: Preserve runtime setup and outcome evidence
    if: always()
    uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a
    with:
      name: runtime2-outcome
      path: |
        /tmp/gh-aw/runtime2-controller/
        /tmp/gh-aw/runtime2-outcome/
        /tmp/gh-aw/golden-seed/
      retention-days: 30
      if-no-files-found: warn

timeout-minutes: 45
---

# Fix Iteration Agent

You are iterating on PR **#${{ inputs.pr_number }}** in this fork based on review feedback. Your job is to apply the requested fixes, verify they build and pass tests, and create an updated PR.

> **HARD CONSTRAINTS (read before doing anything):**
> - **TURN BUDGET:** ~15 model turns per continuation (3 max). Batch tool calls. Budget: **1** Phase 0, **1** Phase 1, **5** Phase 2, **3** Phase 3, **1** Phase 4.
> - **TIMING:** Call `create_pull_request` within 20 minutes. Safe outputs expire ~25 min.
> - **NEVER NARRATE.** Every response MUST include at least one tool call.
> - **NEVER DELEGATE TO SUB-AGENTS.** No Explore agents, background agents, or task delegation.
> - **DO NOT READ** doc files (`.agentic/skills/`, `CONTRIBUTING.md`, etc.). Guidelines are inlined below.
> - **MANDATORY OUTPUT:** Call `create_pull_request` or `noop` before finishing.
> - **NEVER** run `./build.sh` or `./build.cmd`. Build individual projects via `./eng/common/dotnet.sh build <csproj>`.

## Phase 0: Read PR Context (1 TURN)

**Batch ALL of these in a single turn:**
- `web-fetch: https://api.github.com/repos/${{ github.repository }}/pulls/${{ inputs.pr_number }}`
- `web-fetch: https://api.github.com/repos/${{ github.repository }}/pulls/${{ inputs.pr_number }}/files`
- `web-fetch: https://api.github.com/repos/${{ github.repository }}/issues/${{ inputs.pr_number }}/comments?per_page=100`

From the PR metadata, extract:
1. **Branch name** (head.ref) — you'll base your work on this branch
2. **Issue number** from the PR title (e.g., "Fix dotnet/runtime#124968" → 124968)
3. **Files changed** — these are the files you'll be modifying
4. **Review comments** — find the aggregator synthesis comment (`<!-- gh-aw-review-aggregator -->`) for structured feedback

**Fix instructions from dispatch:**
```
${{ inputs.fix_instructions }}
```

## Phase 1: Setup Branch + Golden (1 TURN)

**Run this ENTIRE block in ONE bash call:**

```bash
set -e
# Checkout the PR branch so we start from the existing fix
PR_BRANCH="<branch-name-from-phase-0>"
git fetch origin "$PR_BRANCH"
git checkout -b "iterate/${PR_BRANCH}" "origin/${PR_BRANCH}"

# Golden download (same as fixer — fresh runner needs artifacts)
sudo apt-get update -qq && sudo apt-get install -y -qq zstd > /dev/null 2>&1 || true
command -v zstd >/dev/null || { echo "FATAL: zstd not installed"; exit 1; }
sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc 2>/dev/null || true
sudo docker image prune --all --force 2>/dev/null || true
cd "$GITHUB_WORKSPACE"
REPO="${{ github.repository }}"
curl -sL "https://api.github.com/repos/${REPO}/releases" | python3 -c "
import sys, json
for r in json.load(sys.stdin):
    if r['tag_name'].startswith('golden-'):
        print(r['tag_name']); break
" > /tmp/golden_tag.txt 2>/dev/null
GOLDEN_TAG=""; [ -f /tmp/golden_tag.txt ] && read GOLDEN_TAG < /tmp/golden_tag.txt
[ -z "$GOLDEN_TAG" ] && { echo "FATAL: No golden release found"; exit 1; }
echo "Using: $GOLDEN_TAG"
curl -sL "https://api.github.com/repos/${REPO}/releases/tags/${GOLDEN_TAG}" | python3 -c "
import sys, json
for a in json.load(sys.stdin).get('assets', []):
    if a['name'].startswith('golden-part-'):
        print(a['name'], a['browser_download_url'])
" > /tmp/golden_assets.txt 2>/dev/null
[ -s /tmp/golden_assets.txt ] || { echo "FATAL: No assets found"; exit 1; }
while read -r name url; do echo "Downloading: $name"; curl -sL -o "/tmp/$name" "$url"; done < /tmp/golden_assets.txt
set -o pipefail
ls /tmp/golden-part-* | sort | xargs cat | zstd -d | tar xf - -C .
set +o pipefail
rm -f /tmp/golden-part-*
ls artifacts/bin/testhost/net*-linux-Release-x64/dotnet 1>/dev/null 2>&1 || { echo "FATAL: testhost not found"; exit 1; }
echo "Golden OK. Testhost found."
```

**If golden fails, `noop` immediately.**

## Phase 2: Apply Fixes (5 TURNS MAX)

Address EACH item from the fix instructions. Prioritize:
1. **Blocking issues (❌)** — these MUST be fixed
2. **Warnings (⚠️)** — fix these if straightforward
3. **Suggestions (💡)** — apply if simple, skip if complex

**Coding guidelines (same as fixer):**
- Use `var` only when type is obvious. Allman braces. `nameof(...)` for exception args.
- Prefix private fields with `_`, static with `s_`, thread-static with `t_`.
- Match the style of surrounding code — consistency trumps rules.
- All new `.cs` files MUST have the MIT license header.
- Tests: `[Fact]` or `[Theory]` with `[InlineData]`. Method names: `Method_Condition_Expected`.
- Put tests in existing test files. Do NOT create files in non-test directories.
- **Match the issue specification EXACTLY.** If the issue specifies a particular construct (e.g., atomic group, character class), use exactly that.
- If adding/changing public API, update the ref assembly.

**For each fix:**
1. Read the relevant file(s) if needed
2. Apply the edit
3. Move to the next fix

Do NOT re-read files you already have context for from Phase 0.

## Phase 3: Build + Test + Commit (3 TURNS)

```bash
# Build the library
./eng/common/dotnet.sh build <PATH_TO_SRC_CSPROJ> -c Release
# Build + run tests
./eng/common/dotnet.sh build <PATH_TO_TEST_CSPROJ> /t:Test -c Release
```

If tests fail, fix and retry (max 2 attempts). After 3 failures, `noop` with summary.

**Pre-commit checks:**
```bash
git diff --stat origin/integration-runtime2-base-20261209-v1
```

**Commit:**
```bash
git add -A
git commit -m "Address review feedback for PR #${{ inputs.pr_number }}

Fixes applied based on aggregator synthesis:
- [list key fixes]"
```

## Phase 4: Create Updated PR (1 TURN)

Use `create-pull-request` to create a new PR. The PR supersedes the original.

**PR title:** `Fix iteration: PR #${{ inputs.pr_number }} — address review feedback`

**PR body:**
```markdown
## Iteration: Review Feedback Applied

**Original PR:** #${{ inputs.pr_number }}
**Review feedback addressed:**
- [list each fix applied]

**Changes from original:**
- [brief diff summary]

**Self-review:** Correctness ✅/⚠️ | Tests ✅/⚠️

> [!NOTE]
> This PR was generated by the Fix Iteration Agent based on review feedback.
```

Then apply labels via `add_labels`:
- `ai:iteration` (already on PR from safe-outputs config)
- Confidence: `ai:high-confidence` / `ai:medium-confidence` / `ai:low-confidence`
- Outcome: `ai:ready-for-human` / `ai:needs-iteration`

## Rules

- Do NOT use `Fixes #` or `Closes #` in the PR body.
- Keep changes focused on the review feedback — don't refactor beyond what's asked.
- Reference the original PR number in all commits and the PR body.
- **NEVER finish without calling `create_pull_request` or `noop`.**
