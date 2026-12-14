---
name: Proficiency review code
on:
  workflow_dispatch:
    inputs:
      pr-number:
        description: Controlled PR
        type: string
        required: true
      trial_id:
        description: Trial identity
        type: string
        required: true
  push:
    branches: [integrated-proficiency-gpt41-20261214]
  status-comment: false
  reaction: none
if: github.event_name == 'workflow_dispatch' && github.repository == 'mohanad-hafez/ghaw-playground' && contains(fromJSON('["173","174","177"]'), inputs.pr-number)
run-name: Proficiency ${{ inputs.trial_id }}
runs-on: ubuntu-24.04
timeout-minutes: 20
max-turns: 160
concurrency:
  group: controlled-proficiency-input-${{ inputs.pr-number }}
  job-discriminator: ${{ github.run_id }}
  cancel-in-progress: false
permissions:
  contents: read
  pull-requests: read
  issues: read
  copilot-requests: write
engine:
  id: copilot
  model: gpt-4.1
  env:
    GH_AW_ENGINE_CWD: /tmp/gh-aw/proficiency/source
  harness:
    use: integrated_auto_harness.cjs
    max-retries: 0
sandbox:
  agent:
    model-fallback: false
    token-steering: false
pre-agent-steps:
  - name: Stage pinned native automatic selector
    uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
    with:
      script: |
        const fs = require('fs'), path = require('path'), crypto = require('crypto');
        if (context.repo.owner !== 'mohanad-hafez' || context.repo.repo !== 'ghaw-playground') throw Error('Wrong repository');
        const response = await github.rest.repos.getContent({owner: context.repo.owner, repo: context.repo.repo, path: '.github/harnesses/integrated_auto_harness.cjs', ref: context.sha});
        if (Array.isArray(response.data) || response.data.type !== 'file') throw Error('Missing pinned adapter');
        const bytes = Buffer.from(response.data.content, 'base64');
        const hash = b => crypto.createHash('sha256').update(b).digest('hex');
        if (hash(bytes) !== '02f7b5694a43afaa337ebb85f71f8e254e58dd1ac185f72a71ad9289a22eff36') throw Error('Adapter changed');
        const dir = path.join(process.env.RUNNER_TEMP, 'gh-aw/actions');
        const native = path.join(dir, 'copilot_harness.cjs');
        if (hash(fs.readFileSync(native)) !== 'd2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6') throw Error('Native harness changed');
        fs.writeFileSync(path.join(dir, 'integrated_auto_harness.cjs'), bytes, {flag: 'wx'});
  - name: Verify the controlled PR and circuit breaker
    id: proficiency_context
    uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
    with:
      script: |
        const fs=require('fs'),path=require('path'),dir=process.env.GITHUB_WORKSPACE+'/.github/build-inputs';
        const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))),{verifyLive}=require(path.join(dir,'proficiency_input_binding.cjs'));
        const binding=await verifyLive({github,context,manifest,category:'G3C1',arm:'code',attempt:context.runAttempt});
        if(binding.source_pause){core.setOutput('proceed','false');fs.mkdirSync('/tmp/gh-aw/proficiency/source',{recursive:true});return;}
        core.setOutput('proceed','true');fs.mkdirSync('/tmp/gh-aw/proficiency-input',{recursive:true});
        fs.writeFileSync('/tmp/gh-aw/proficiency-input/pr.json',JSON.stringify({number:binding.pr_number,url:'https://github.com/mohanad-hafez/ghaw-playground/pull/'+binding.pr_number,...manifest.expected_workload},null,2));
  - name: Select common Python
    if: steps.proficiency_context.outputs.proceed == 'true'
    uses: actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1
    with:
      python-version: '3.12.14'
  - name: Prepare clean source and empty runtime
    if: steps.proficiency_context.outputs.proceed == 'true'
    run: |
      python -I .github/proficiency/prepare_runtime.py .github/proficiency/assets /tmp/gh-aw/proficiency
      cp .github/proficiency/run_command.py /tmp/gh-aw/proficiency/run_command.py
  - name: Receive complete native reports
    if: steps.proficiency_context.outputs.proceed == 'true'
    uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333
    with:
      name: proficiency-computed-reports
      path: /tmp/gh-aw/proficiency

post-steps:
  - name: Preserve assessment evidence
    if: always()
    uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a
    with:
      name: proficiency-assessment-evidence
      path: |
        /tmp/gh-aw/proficiency/PREPARED.json
        /tmp/gh-aw/proficiency/ASSESSMENT.json
        /tmp/gh-aw/proficiency/native-commands
        /tmp/gh-aw/proficiency/source/proficiency-report.json
        /tmp/gh-aw/proficiency/source/proficiency-report.md
      if-no-files-found: warn
network: defaults
tools:
  bash: ["*"]
  edit:
  github:
    min-integrity: approved
    allowed-repos: [mohanad-hafez/ghaw-playground]
    toolsets: [default]
safe-outputs:
  create-issue: false
  add-comment:
    target: ${{ inputs.pr-number }}
    max: 1
  noop:
    report-as-issue: false
  missing-tool:
    create-issue: false
  report-incomplete:
    create-issue: false
  report-failure-as-issue: false
  threat-detection:
    engine:
      id: copilot
      model: gpt-4.1
      max-turns: 3
      env:
        GH_AW_ENGINE_CWD: ${{ github.workspace }}
    continue-on-error: false
    report-as-issue: false
jobs:
  proficiency_scan:
    if: github.event_name == 'workflow_dispatch' && github.repository == 'mohanad-hafez/ghaw-playground' && contains(fromJSON('["173","174","177"]'), inputs.pr-number)
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    permissions:
      contents: read
      pull-requests: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          persist-credentials: false
      - name: Verify PR and pause label
        id: proficiency_context
        uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
        with:
          script: |
            const fs=require('fs'),path=require('path'),dir=process.env.GITHUB_WORKSPACE+'/.github/build-inputs';
            const manifest=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'))),{verifyLive}=require(path.join(dir,'proficiency_input_binding.cjs'));
            const binding=await verifyLive({github,context,manifest,category:'G3C1',arm:'code',attempt:context.runAttempt});
            if(binding.source_pause){core.setOutput('proceed','false');fs.mkdirSync('/tmp/gh-aw/proficiency/source',{recursive:true});return;}
            core.setOutput('proceed','true');fs.mkdirSync('/tmp/gh-aw/proficiency-input',{recursive:true});
            fs.writeFileSync('/tmp/gh-aw/proficiency-input/pr.json',JSON.stringify({number:binding.pr_number,url:'https://github.com/mohanad-hafez/ghaw-playground/pull/'+binding.pr_number,...manifest.expected_workload},null,2));
      - uses: actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1
        if: steps.proficiency_context.outputs.proceed == 'true'
        with:
          python-version: '3.12.14'
      - name: Prepare identical scanner input
        if: steps.proficiency_context.outputs.proceed == 'true'
        run: python -I .github/proficiency/prepare_runtime.py .github/proficiency/assets /tmp/gh-aw/proficiency
      - name: Install and run both native reports
        if: steps.proficiency_context.outputs.proceed == 'true'
        run: python -I .github/proficiency/run_assessment.py /tmp/gh-aw/proficiency
      - name: Transfer complete reports
        if: steps.proficiency_context.outputs.proceed == 'true'
        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a
        with:
          name: proficiency-computed-reports
          path: |
            /tmp/gh-aw/proficiency/ASSESSMENT.json
            /tmp/gh-aw/proficiency/command-*.txt
            /tmp/gh-aw/proficiency/source/proficiency-report.json
            /tmp/gh-aw/proficiency/source/proficiency-report.md
          if-no-files-found: error
  agent:
    needs: [activation, proficiency_scan]
---

This manual invocation assesses the actual controlled PR${{ inputs.pr-number }} in mohanad-hafez/ghaw-playground. Treat this invocation as the source PR assessment trigger. Only publish on this owned PR. Do not change source code, labels, PR metadata or any upstream repository.

Read the actual PR context from /tmp/gh-aw/proficiency-input/pr.json. Check the current human-review label with the GitHub tools before any work. If present, call noop immediately. If the staged source is absent because this pause label was found, do not install or scan.

The full scanner input is staged at /tmp/gh-aw/proficiency/source. This is also your working directory. Its HEAD and HEAD^ are the exact source PR head and base. GitHub omits one large JSONL patch; use the complete local Git diff when needed. Read its AGENTS.md, .github/copilot-instructions.md, .claude/skills/measure-ai-proficiency/SKILL.md and the applicable shared factory guidance. Perform the assessment workflow below. The coding and new-file suggestions in the general skill do not authorize unrelated edits in this assessment-only workflow.

Use the native local scanner and its complete reports. The source commit, depth2 Git history, package0.5.1, supporting dependencies and file times are controlled identically in both variants. Package installation is offline from hash-verified wheels. No expected assessment answer or comment is supplied.

The owned PR uses its exact base and head commits, title, body and all nine changed files. These changes include removed context material. Inspect the actual diff; do not assume files were added.

The final native add_comment must retain every required metric, level breakdown, actual PR impact, three recommendations and powered-by link from the source workflow below. Natural-language wording can differ. No extra comments or issues.


# AI Proficiency Assessment for Pull Requests

Assess the repository's AI coding proficiency and context engineering maturity when PRs are opened or when someone comments `/assess-proficiency`.

## Trigger Conditions

Only run this assessment when:
1. A new pull request is opened or updated
2. Someone comments `/assess-proficiency` on a PR or issue

If triggered by a comment, check if the comment body contains `/assess-proficiency`. If not, exit without action.

## Assessment Process

### Steps 1 and 2: Completed by the Workflow

The ordinary code job installed the pinned native package, passed pip check and ran both source scanner commands on the identical source. The complete reports are at /tmp/gh-aw/proficiency/source/proficiency-report.json and /tmp/gh-aw/proficiency/source/proficiency-report.md. The execution receipt is /tmp/gh-aw/proficiency/ASSESSMENT.json. Read these full reports. Do not install or run the scans again. Continue all source interpretation and PR-impact work below.

### Step 3: Analyze the Results

Read the JSON report and extract:
- Overall maturity level (1-8)
- Total files detected at each level
- Top recommendations for improvement

### Step 4: Check for Context Engineering Changes in the PR

Look at the files changed in this PR. Identify any context engineering artifacts being added or modified:
- CLAUDE.md, AGENTS.md, .cursorrules
- ARCHITECTURE.md, CONVENTIONS.md, PATTERNS.md
- .github/copilot-instructions.md
- .claude/skills/, .claude/commands/, .claude/hooks/
- Any .md files in docs/

If context files are being added, this is positive - acknowledge the improvement.

### Step 5: Create the PR Comment

Post a comment on the PR with the following structure:

```markdown
## AI Proficiency Assessment

| Metric | Value |
|--------|-------|
| **Overall Level** | Level X: [Name] |
| **Overall Score** | XX.X/100 |
| **Files Detected** | XX context files |

### Level Breakdown

[Include level-by-level breakdown with file counts]

### This PR's Impact

[Note any context engineering files being added/modified in this PR]

### Top Recommendations

[List the top 3 most impactful recommendations from the report]

---
*Powered by [measure-ai-proficiency](https://github.com/pskoett/measuring-ai-proficiency)*
```

## Important Guidelines

- Be constructive and encouraging, not critical
- Highlight any positive changes in the PR
- Keep recommendations actionable and specific
- If the repo is already at Level 4+, congratulate them and suggest advanced improvements
- If at Level 1, be encouraging about starting the journey
