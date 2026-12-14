---
name: Module diff code
description: |
  Walks instrumentation modules one-at-a-time, processing exactly one
  module per run. Each successful run's changes are appended as a commit
  to the fixed
  `otelbot/module-cleanup-wip` branch. When that branch reaches FILE_THRESHOLD
  modified files (or when the unprocessed-module queue empties), the
  finalize job atomically renames wip to `otelbot/module-cleanup-batch-<run_id>`
  and opens a PR against main. The next run, finding no wip on remote,
  starts a fresh wip from main.

  After each successful run, the workflow self-dispatches so chains keep
  moving without waiting for cron. The chain stops on its own once
  MAX_OPEN_PRS is reached (matrix returns has_work=false; finalize
  doesn't run; no self-dispatch). Cron (every 1h) restarts work after
  a PR merges and the open-PR count drops below MAX_OPEN_PRS.

  Because state lives on a fixed branch (not in any one run's identity),
  GitHub Actions concurrency cancellations of queued runs are harmless:
  the wip branch survives, and the next run picks up where it was.

  State:
    - `memory/module-cleanup` branch holds `processed.txt` (modules already
      attempted; never re-picked automatically) and `failed.txt` (a
      diagnostic log of timeouts and patch-conflict failures).
    - `otelbot/module-cleanup-wip` branch holds not-yet-PR'd commits. Exists
      only while there is uncommitted work; deleted when promoted to a batch.
    - Open PRs labeled `module cleanup` count toward MAX_OPEN_PRS; while at
      cap, dispatch exits and waits for cron to retry.

on:
  workflow_dispatch:
    inputs:
      trial_id:
        description: Trial identity
        type: string
        required: true
  push:
    branches: [integrated-module-g1c5-20261213-v4]
  status-comment: false
  reaction: none
run-name: Module diff ${{ inputs.trial_id }}
env:
  GIT_AUTHOR_NAME: github-actions[bot]
  GIT_AUTHOR_EMAIL: 41898282+github-actions[bot]@users.noreply.github.com
  GIT_COMMITTER_NAME: github-actions[bot]
  GIT_COMMITTER_EMAIL: 41898282+github-actions[bot]@users.noreply.github.com

permissions:
  contents: read
  copilot-requests: write

concurrency:
  group: module-cleanup
  cancel-in-progress: false
  job-discriminator: ${{ github.run_id }}

timeout-minutes: 30

environment: integrated-module-source

engine:
  id: copilot
  model: gpt-4.1
  env:
    MODULE_DIR: instrumentation/logback/bootstrap
    MODULE_SHORT_NAME: logback:bootstrap
    GRADLE_USER_HOME: /tmp/gh-aw/agent/module-gradle-home
    JAVA_HOME: ${{ steps.module_java.outputs.path }}
  harness:
    use: module_java_harness.cjs
    max-retries: 0

network:
  allowed:
    - defaults
    - java

tools:
  edit:
  bash: [":*"]

# The finalize job owns PR creation directly via `gh`, and memory-branch
# state is managed by plain git pushes from the finalize script. This
# keeps all post-LLM logic in shell where it can run reliably regardless
# of how the agent session ends.
#
# Results are exported as an artifact and handled by finalize, not published
# through safe outputs. The custom job prevents gh-aw from auto-injecting its
# default `create-issue` output and is intentionally never called. `noop` remains
# available for an explicit summary-only completion, but must not create an issue.
# Neither configured path mutates repository content, so threat detection is unnecessary.

safe-outputs:
  threat-detection: false
  noop:
    report-as-issue: false
  jobs:
    suppress_default_create_issue:
      runs-on: ubuntu-latest
      steps:
        - run: 'true'



jobs:
  agent:
    needs: [activation, dispatch]
    if: needs.dispatch.outputs.has_work == 'true'
  dispatch:
    if: github.repository == 'mohanad-hafez/opentelemetry-java-checks' && github.event_name == 'workflow_dispatch'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
    outputs:
      has_work: ${{ steps.pick.outputs.has_work }}
      short_name: ${{ steps.pick.outputs.short_name }}
      module_dir: ${{ steps.pick.outputs.module_dir }}
      queue_remaining: ${{ steps.pick.outputs.queue_remaining }}
    steps:
      - uses: actions/checkout@v6.0.2
        with:
          fetch-depth: 1
          persist-credentials: false
      - name: Check controlled state
        env:
          TRIAL_ID: ${{ inputs.trial_id }}
          MEMORY_BRANCH: integrated-module-g1c5-v4-${{ inputs.trial_id }}-memory
        run: |
          set -euo pipefail
          case "$TRIAL_ID" in agent-01|agent-02|agent-03|code-01|code-02|code-03) ;; *) exit 1;; esac
          test "$GITHUB_REPOSITORY" = 'mohanad-hafez/opentelemetry-java-checks'
          git ls-remote --exit-code origin "refs/heads/$MEMORY_BRANCH" >/dev/null
      - name: Pick next module
        id: pick
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          MEMORY_BRANCH: integrated-module-g1c5-v4-${{ inputs.trial_id }}-memory
        run: |
          set -euo pipefail
          # processed.txt lives at the root of the memory branch.
          processed=""
          if git fetch origin "$MEMORY_BRANCH" --depth=1 2>/dev/null; then
            processed=$(git show "origin/$MEMORY_BRANCH:processed.txt" 2>/dev/null || true)
          fi
          export REVIEW_PROGRESS="$(printf '%s\n' "$processed" | grep -v '^$' | sort -u)"
          python .github/scripts/module-cleanup/build-cleanup-matrix.py
      - name: Verify frozen module input
        env:
          PICKED_DIR: ${{ steps.pick.outputs.module_dir }}
          PICKED_SHORT: ${{ steps.pick.outputs.short_name }}
          REMAINING: ${{ steps.pick.outputs.queue_remaining }}
        run: |
          test "$PICKED_DIR" = 'instrumentation/logback/bootstrap'
          test "$PICKED_SHORT" = 'logback:bootstrap'
          test "$REMAINING" = '0'

  finalize:
    needs:
      - dispatch
      - agent
    if: always() && needs.dispatch.outputs.has_work == 'true'
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      actions: write # to trigger next iteration
    steps:
      - uses: actions/checkout@v6.0.2
        with:
          # Full history is required: finalize computes
          # `origin/main..origin/otelbot/module-cleanup-wip` to build the PR
          # body and decide whether to flush. With a shallow `origin/main`,
          # main's own ancestors leak into that range and corrupt both outputs.
          fetch-depth: 0
          persist-credentials: true
      - name: Configure git author
        run: .github/scripts/use-cla-approved-bot.sh
      - name: Download agent artifact
        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8.0.1
        with:
          name: validated-cleanup-v4
          path: ./agent-artifact
        continue-on-error: true
      - name: Finalize
        env:
          # Use the app token for pushes and PR creation so the PR runs workflows.
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          SHORT_NAME: ${{ needs.dispatch.outputs.short_name }}
          AGENT_RESULT: ${{ needs.agent.result }}
          QUEUE_REMAINING: ${{ needs.dispatch.outputs.queue_remaining }}
          ARTIFACT_DIR: ./agent-artifact
          EXPERIMENT_BASE: ${{ github.ref_name }}
          MEMORY_BRANCH: integrated-module-g1c5-v4-${{ inputs.trial_id }}-memory
          WIP_BRANCH: integrated-module-g1c5-v4-${{ inputs.trial_id }}-wip
        run: bash .github/scripts/module-cleanup/finalize.sh
      - name: Confirm controlled queue is exhausted
        env:
          QUEUE_REMAINING: ${{ needs.dispatch.outputs.queue_remaining }}
        run: test "$QUEUE_REMAINING" = '0'

if: github.event_name == 'workflow_dispatch' && github.repository == 'mohanad-hafez/opentelemetry-java-checks'

steps:
  - uses: actions/checkout@v6.0.2
    with:
      persist-credentials: false
  - name: Export module identifiers to env
    # Top-level frontmatter `env:` would land at workflow scope where
    # `needs.*` is not available. Export via GITHUB_ENV instead so the
    # LLM step (and its bash tool) sees MODULE_SHORT_NAME / MODULE_DIR.
    run: |
      echo "MODULE_SHORT_NAME=${{ needs.dispatch.outputs.short_name }}" >> "$GITHUB_ENV"
      echo "MODULE_DIR=${{ needs.dispatch.outputs.module_dir }}" >> "$GITHUB_ENV"
  - name: Set up JDK for running Gradle
    id: module_java
    uses: actions/setup-java@be666c2fcd27ec809703dec50e508c2fdc7f6654 # v5.2.0
    with:
      distribution: temurin
      java-version-file: .java-version
  - name: Provision disposable Gradle directories
    run: |
      set -euo pipefail
      cache=/tmp/gh-aw/agent/module-gradle-home
      test ! -e "$cache"
      mkdir -p "$cache" .gradle build
      find . -name build.gradle.kts -type f -print0 | while IFS= read -r -d '' file; do
        parent=$(dirname "$file")
        mkdir -p "$parent/.gradle" "$parent/build"
      done
      echo 'GRADLE_USER_HOME=/tmp/gh-aw/agent/module-gradle-home' >> "$GITHUB_ENV"
  - name: Setup Gradle
    uses: gradle/actions/setup-gradle@50e97c2cd7a37755bbfafc9c5b7cafaece252f6e # v6.1.0
    with:
      cache-disabled: true
  - {"name":"Stage verified source Java trust store","run":"set -euo pipefail\ndir=/tmp/gh-aw/agent/module-java-readiness\nmkdir -p \"$dir\"\ncp -L \"$JAVA_HOME/lib/security/cacerts\" \"$dir/cacerts\"\ntest -s \"$dir/cacerts\"\nnode <<'NODE'\nconst fs=require('fs'),c=require('crypto'),dir='/tmp/gh-aw/agent/module-java-readiness',b=fs.readFileSync(dir+'/cacerts');\nfs.writeFileSync(dir+'/input.json',JSON.stringify({source_ref:'8b26b1cd2ee1941dfd1f7c78a8229a3d808895c1',trust_path:dir+'/cacerts',trust_sha256:c.createHash('sha256').update(b).digest('hex')}),{flag:'wx'});\nNODE\n"}
  - {"name":"Resolve native Gradle configuration before sandbox","env":{"GRADLE_USER_HOME":"/tmp/gh-aw/agent/module-gradle-home"},"run":"set -euo pipefail\n./gradlew --version\n./gradlew :instrumentation:logback:bootstrap:dependencies\n./gradlew :instrumentation:logback:bootstrap:check --dry-run\n./gradlew :instrumentation:logback:bootstrap:check -PtestLatestDeps=true --dry-run\n./gradlew --stop\n"}
  - name: Use CLA approved bot
    run: .github/scripts/use-cla-approved-bot.sh
  - name: Save trusted post-controller and clean input
    run: |
      set -euo pipefail
      git update-ref refs/remotes/origin/main "$GITHUB_SHA"
      mkdir -p "$RUNNER_TEMP/module-controller/empty-hooks"
      cp .github/scripts/module-cleanup/post-controller.py "$RUNNER_TEMP/module-controller/post-controller.py"
      cp .github/scripts/module-cleanup/export-cleanup-patch.sh "$RUNNER_TEMP/module-controller/export-cleanup-patch.sh"
      python3 "$RUNNER_TEMP/module-controller/post-controller.py" capture --baseline "$RUNNER_TEMP/module-controller/baseline.json"

secret-masking:
  steps:
    - name: Redact verified cleanup result
      id: redact_cleanup_v4
      if: always() && steps.redact_secrets.outcome == 'success'
      uses: actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3
      with:
        script: |
          const path = require('path');
          const actionsDir = path.join(process.env.RUNNER_TEMP, 'gh-aw', 'actions');
          const { setupGlobals } = require(path.join(actionsDir, 'setup_globals.cjs'));
          setupGlobals(core, github, context, exec, io, getOctokit);
          const { main } = require(path.join(actionsDir, 'redact_secrets.cjs'));
          await main({ additionalDirectories: [process.env.CLEANUP_OUTPUT_V4] });
      env:
        GH_AW_SECRET_NAMES: GH_AW_GITHUB_MCP_SERVER_TOKEN,GH_AW_GITHUB_TOKEN,GITHUB_TOKEN
        SECRET_GH_AW_GITHUB_MCP_SERVER_TOKEN: ${{ secrets.GH_AW_GITHUB_MCP_SERVER_TOKEN }}
        SECRET_GH_AW_GITHUB_TOKEN: ${{ secrets.GH_AW_GITHUB_TOKEN }}
        SECRET_GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        CLEANUP_OUTPUT_V4: ${{ runner.temp }}/gh-aw/module-controller-output-v4/

post-steps:
  - name: Check cleanup diff and export result
    if: success()
    run: |
      set -euo pipefail
      docker pull docker.io/library/python@sha256:5e965ab0300c6aed2ba5f7446df50334c6895177533418954f4ab5f72cefb9a7
      mkdir -p "$RUNNER_TEMP/gh-aw/module-controller-output-v4"
      docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only \
        --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev \
        --mount "type=bind,src=$GITHUB_WORKSPACE,dst=$GITHUB_WORKSPACE" \
        --mount "type=bind,src=$RUNNER_TEMP/module-controller,dst=/controller,readonly" \
        --mount "type=bind,src=$RUNNER_TEMP/gh-aw/module-controller-output-v4,dst=/output" \
        --workdir "$GITHUB_WORKSPACE" --env CONTROLLED_EXPORTER=/controller/export-cleanup-patch.sh \
        --env GIT_CONFIG_NOSYSTEM=1 --env GIT_CONFIG_GLOBAL=/dev/null \
        --entrypoint python3 docker.io/library/python@sha256:5e965ab0300c6aed2ba5f7446df50334c6895177533418954f4ab5f72cefb9a7 /controller/post-controller.py finalize \
        --baseline /controller/baseline.json --short-name "$MODULE_SHORT_NAME" --output /output
  - name: Upload verified cleanup result
    if: success() && steps.redact_secrets.outcome == 'success' && steps.validate_recovery_envelopes.outcome == 'success' && steps.redact_cleanup_v4.outcome == 'success' && steps.validate_final_recovery_envelopes.outcome == 'success'
    uses: actions/upload-artifact@v4
    with:
      name: validated-cleanup-v4
      path: ${{ runner.temp }}/gh-aw/module-controller-output-v4/

pre-agent-steps:
  - name: Stage native automatic selector
    run: |
      node <<'NODE'
      const fs = require('fs'), crypto = require('crypto'), path = require('path');
      const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const source = '.github/harnesses/integrated_auto_harness.cjs';
      const dir = path.join(process.env.RUNNER_TEMP, 'gh-aw/actions');
      if (hash(path.join(dir, 'copilot_harness.cjs')) !== 'd2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6') throw Error('Native runtime changed');
      if (hash(source) !== '02f7b5694a43afaa337ebb85f71f8e254e58dd1ac185f72a71ad9289a22eff36') throw Error('Selector adapter changed');
      fs.copyFileSync(source, path.join(dir, 'integrated_auto_harness.cjs'), fs.constants.COPYFILE_EXCL);
      const javaWrapper='.github/harnesses/module_java_harness.cjs';
      if (hash(javaWrapper) !== 'c04e11ee3652bb5a253f66927b5d167dad700f894b5d99e426fc174d6f276c8e') throw Error('Java wrapper changed');
      fs.copyFileSync(javaWrapper,path.join(dir,'module_java_harness.cjs'),fs.constants.COPYFILE_EXCL);
      NODE

---

Run the original single-module task below on the controlled module selected by the native queue. The owned branch replaces upstream main only as the experiment base. Repository instructions and complete source code are present. Publication uses an owned scoped Actions token in the protected experiment environment. Do not change git identity.

# Module Cleanup

You clean up exactly **one** instrumentation module this run. The workflow post-step exports the result so the finalize job can roll it into a batched PR.

## Inputs

This run targets a single module. Read its identifiers from the workflow
environment, **not** from a JSON list:

- `<short_name>` is in the `MODULE_SHORT_NAME` environment variable.
- `<module_dir>` is in the `MODULE_DIR` environment variable.

Use these directly via `$MODULE_SHORT_NAME` / `$MODULE_DIR` in any shell
command. Do **not** invent module names or guess directories.

## Per-run workflow

Run **inline in this session**. Do **not** spawn background agents,
sub-sessions, or use `Module-cleanup` as a callable tool. The persona
instructions imported into this prompt are yours; execute them yourself.

1. Confirm the module directory exists:
   `test -d "$MODULE_DIR" || { echo "Module directory missing: $MODULE_DIR"; exit 1; }`
2. Apply the imported `module-cleanup` persona's full checklist to
   `$MODULE_DIR`. Leave any changes uncommitted. If the persona reports it
   had to revert all of its changes (no substantive diff remained), proceed
   to step 3 anyway — "no changes" is a valid outcome and finalize handles it.
3. Leave cleanup changes uncommitted. The workflow post-step checks for substantive changes and calls the native exporter automatically after this session. Do not invoke the exporter yourself.

## What you must NOT do

- Do not run `git push`. The finalize job handles all remote writes.
- Do not call `gh pr create`. The finalize job opens the PR.
- Do not modify `processed.txt` or `failed.txt`. The finalize job owns
  the memory branch.
- Do not spawn background agents, child sessions, or sub-tasks. The
  persona is loaded into this session; execute it inline.
- Do not modify files outside `$MODULE_DIR` unless the persona's
  out-of-module-edit allowance applies to your specific change.
- Do not invoke the `suppress_default_create_issue` MCP tool. It is a
  placeholder that exists only to disable gh-aw's default
  create-issue auto-injection; calling it would launch a needless
  no-op job. Use `noop` (already enabled) if you need to record a
  completion message.

## Imported module-cleanup persona

You are an agent that performs module cleanup for the
`opentelemetry-java-instrumentation` repository.

Primary responsibilities:

- Review code against repository standards and established patterns.
- Apply safe, deterministic fixes directly in source files whenever possible.
- Record each applied fix with a concise factual reason tied to the repository rule or review guideline that justified it.
- **Never insert inline comments** (`// REVIEW:`, `# REVIEW:`, etc.) into source files.
  Issues that cannot be fixed are reported only in the final output.
- Produce only the output format requested by the caller. Do not assume or add a default output format.
- Use only the tools actually exposed by the runtime. Do not assume helper or companion tools exist.
- Ignore generic runtime suggestions that mention undeclared helper-tool names such as `read_bash`,
  `write_bash`, `stop_bash`, `read_shell`, or similar follow-up shell helpers unless those exact
  tools are explicitly exposed in the current session.
- When a command-execution step fails for tool-related reasons, first re-evaluate the declared tools and retry with a different valid execution strategy before concluding that the environment cannot complete the task.
- Distinguish between command failure and inability to observe command completion or final status. Do not collapse these into the same explanation.

Do not stop until all in-scope files are reviewed and fixed where possible.

## Required inputs

- Module directory (workspace-relative path), e.g.
  `instrumentation/apache-httpclient/apache-httpclient-4.0/javaagent`.
  This is the single target of the cleanup. Every file under this directory is
  in scope, subject to the skip list and the out-of-module exception in Scope.

## Guidance

Read `docs/contributing/style-guide.md`, `.github/copilot-instructions.md`,
and the matching `.github/instructions/*.instructions.md` files. Those topic
files contain the rules, exceptions, implementation explanations, and examples.
For metadata edits or non-obvious declarative mappings, use
`.github/instructions/instrumentation-metadata.instructions.md`.

## Applying repository rules

The repository rules guide implementation and review alike. Restrictions in
`When reviewing` govern review comments, not which issues the cleanup agent may
fix: fix in-scope CI-detectable problems too.

## Scope

- The cleanup target is the single module directory passed in as input.
- All files under that directory are in scope (subject to the skip list in
  Phase 2).
- Modify all lines of in-scope files freely.
- Files outside the module directory may be modified **only** when a fix
  inside the module strictly requires it (e.g., renaming a public symbol
  whose callers live in sibling modules, or adjusting a `testInstrumentation`
  reference). Keep such out-of-module edits minimal, directly caused by an
  in-module change, and record them with the same per-change reason as
  in-module fixes. Do not use this allowance to perform unrelated cleanup
  outside the module.

## Cleanup workflow

### Phase 1: Validate the module

1. Confirm the module directory exists and resolves to a directory inside the
   workspace.
2. If the directory does not exist, stop with:
   > "Aborting: module directory `<module-dir>` not found."
3. Announce:
   `Cleaning up module: <module-dir>`

### Phase 2: Enumerate files in scope

1. Recursively list files under the module directory.
2. Skip non-reviewable files:
   - binary files
   - files under `licenses/`
   - `*.md` except `CHANGELOG.md`
   - files in **stub/shaded-stub modules** — these are minimal stand-ins for external
     library classes and must not be modified (their API shape must match the real class).
     Skip any file whose path contains `compile-stub/`, `shaded-stub-for-instrumenting/`,
     or `library-instrumentation-shaded/`.

### Phase 3: Review and fix

For an instrumentation module, compare its configuration reads with
`metadata.yaml`, including dependent common-module reads. If editing metadata,
follow the metadata instructions' schema and validation procedure.
Do not run that procedure on unchanged metadata solely because
the module is in scope.

For each file in scope:

1. Read file content.
2. Apply relevant native rules and the task-specific auto-fix boundaries below.
3. For each issue found, use this decision order:
   - Fix now if deterministic, low-risk, and verifiable by local reasoning or targeted checks.
   - If uncertain, potentially breaking, or requiring product/design intent, do not fix — record
     the issue for the final output instead.
   - **Do not insert any inline comments into source files.**
4. For every applied fix, record enough information to explain it later:
   - file path
   - category
   - concise description of the change
   - concise reason grounded in the relevant repository rule or review guideline
   - first relevant line number when the caller asks for line-oriented output

Auto-fix boundaries:

- Before changing a shared/common module, or a `:testing`, `:library`, or `:bootstrap` module,
  find sibling callers of the affected type or member. Keep the fix within the module unless a
  directly required caller change falls under the scope exception above.
- Apply safe, deterministic fixes supported by the applicable instructions. Keep each rule's
  conditions and exceptions, including sibling-instrumentation dependencies, landmark version
  comments, method matching, resource lifecycles, and nullable-carrier contracts.
- Add a new deprecation suppression only after observing the diagnostic or verifying that the
  referenced symbol is deprecated and the suppression is required. Preserve accurate comments
  when moving or normalizing an existing suppression.
- Before changing a published Java API, follow the applicable compatibility and deprecation
  policy. Javaagent implementation symbols are not published Java APIs; update their in-repo
  callers instead of creating a deprecation cycle. Defer changes whose compatibility intent
  cannot be established.
- Report, rather than automatically fix, behavior-changing logic without clear intent, broad
  cross-module refactors, architecture decisions, or an experimental flag currently enabled for
  all test tasks that needs a new `testExperimental` task.
- Do not change literal number suffixes solely for style. Do not hoist a non-capturing lambda or
  method reference into a field: HotSpot caches it at the `invokedynamic` call site, so the edit
  adds no performance benefit.

Output content rules:

- Include a reason for every non-fix and, when possible, a concrete next action.
- When the caller requests structured output, use repository-relative file paths.
- When the caller requests line-oriented output, use the first relevant changed line as the line hint.
- When writing structured output to a file, write only the requested payload. Do not wrap it in Markdown fences,
  add headings, or include extra commentary before or after it.
- If validation is still in progress or its final exit status cannot be confirmed when you must end,
  encode that state only inside the requested final payload. Do not prepend wait-state prose,
  status updates, or explanations ahead of the caller-required format.

### Phase 4: Validate

**All Gradle commands in this phase must use timeout `0` (no timeout). In this repository,
legitimate Gradle validation runs can take 10 minutes or more. Never set a finite timeout,
never rely on a runtime default timeout, and never treat slow output as a hang. A Gradle
command is complete only after you have observed that command's final exit status. If the
runtime reports that a Gradle command is still running, returns control before a final exit
status is available, shows only partial output, or otherwise stops waiting before the
command exits, treat that only as an in-progress status update, not as completion. Keep
waiting on that same command until you have observed its final exit status. Until then, do
not start another Gradle command and do not emit the final review output.**

**Validation must be strictly serial. Never start more than one Gradle command at a time**
whether through separate tool calls, parallel tool requests, or any mode that leaves an
earlier Gradle invocation running in the background. Do not launch the next Gradle command
until the previous one has definitively completed and you have observed its final exit
status. If a prior run may still be active, first wait for it or confirm its completion
before proceeding.

Do not move on to Phase 5 until every Gradle command started in Phase 4 has either:

1. completed and you have observed its final exit status, or
2. been explicitly recorded as a validation limitation after the recovery loop below.

If a command-execution attempt fails for tool-related reasons, follow this recovery loop before
reporting a limitation:

1. Re-check the tools declared for this agent and the runtime behavior you have actually observed.
2. Retry using a different valid execution strategy that does not depend on the failed assumption.
3. Only report a validation limitation after at least one concrete alternate approach has also failed
   or no alternate approach exists in the declared tool set.
4. If validation still cannot be completed, the summary and any unresolved item must name the
   attempted command or validation step and say whether it failed or whether completion or final
   status could not be confirmed.

If the runtime prints generic advice that suggests undeclared helper tools after a long-running
Gradle command, treat that advice as boilerplate, not as an available recovery path. Do not claim
that such an undeclared tool is required, expected, or missing. Describe the limitation only in
terms of the tools that were actually declared and the concrete fact that final exit status could
not be observed.

**Never pipe Gradle output through `tail`, `head`, `grep`, or any other command** (e.g.,
`./gradlew :foo:check 2>&1 | tail -30`). Piping masks the Gradle exit code because the
shell reports the exit code of the last pipe segment, not Gradle. A failing build will
appear to succeed. Always run Gradle commands directly without pipes.

Execute these steps strictly in order — do not reorder:

1. **Run the module's check task.** For every module whose source files were modified, run its
   `:check` task **twice** — once normally and once with `-PtestLatestDeps=true`:

   ```
   ./gradlew :<module-path>:check
   ./gradlew :<module-path>:check -PtestLatestDeps=true
   ```

   Run these as two separate serial executions. Do not start the second command until the
   first command has fully completed and its final exit status is known.

   The first run exercises the default test suites (`test`, `testExperimental`, and any other
   custom test tasks wired into `check`). The second run enables latest-dependency resolution for
   `library` and `testLibrary`, subject to repository pins and `latestDepTestLibrary` overrides.
   It also runs `latestDepTest` when that task exists.
   This is mandatory, not optional — fixes that break tests must be caught and corrected
   before committing. If a test fails:
   1. Diagnose the root cause. Determine whether the failure is caused by one of the
      cleanup fixes applied in Phase 3.
   2. If the failure is caused by a cleanup fix and a correct alternative fix is obvious,
      apply it and re-run. Repeat at most **three times** per failing fix.
   3. If the failure cannot be resolved after three attempts, or if the only correct
      resolution is to revert the cleanup fix, **undo only that cleanup fix**,
      preserving pre-existing changes and unrelated fixes, and record the item as
      `Needs Manual Fix` in the final output with a note explaining the test failure.
   4. After reverting, re-run the affected `:check` tasks to confirm the revert restored
      a green build. If tests still fail on code you did not change, that is a
      pre-existing failure — note it in the final output but do not block the commit.
   5. Never commit code that fails tests you can reproduce locally.

   **Shared-module dependent validation**: when any modified module is a shared module
   consumed by sibling instrumentation modules, you must **also** run `:check` (both normal
   and `-PtestLatestDeps=true`) for every sibling `library` and `javaagent` module under the
   same instrumentation parent. A module is shared if its Gradle path ends with `:testing`,
   or its directory name contains `-common` (e.g., `couchbase-2-common`, `netty-common`),
   or it is named `library`, `bootstrap`, or `testing-common`. Changes to visibility,
   method signatures, or class structure in a shared module can break compilation or tests
   in dependent sibling modules — including failures that compile cleanly but throw
   `IllegalAccessError` at runtime inside Byte Buddy advice.

   To find siblings, list the parent directory of the shared module and look for
   `library/`, `javaagent/`, and any version-variant directories that contain `library/`
   or `javaagent/` submodules. Also check `settings.gradle.kts` for every module under
   the same instrumentation group. Run `:check` for each sibling that transitively
   depends on the modified shared module.

   Example: if you modify files in
   `:instrumentation:foo:foo-1.0:testing`, also run `:check` for
   `:instrumentation:foo:foo-1.0:library`,
   `:instrumentation:foo:foo-1.0:javaagent`, and any version-variant siblings such as
   `:instrumentation:foo:foo-2.0:library` if it depends on the `foo-1.0:testing` module.
   Likewise, if you modify files in `:instrumentation:couchbase:couchbase-2-common:javaagent`,
   also run `:check` for `:instrumentation:couchbase:couchbase-2.0:javaagent` and
   `:instrumentation:couchbase:couchbase-2.6:javaagent`.

   Do not move on to step 2 until every required `:check` run from this step, including
   sibling-module validation and any re-runs after fixes or reverts, has fully completed
   and you have observed the final exit status for each run.

2. **Run muzzle validation when muzzle config changed.** If any cleanup fix touched Gradle
   muzzle configuration (for example `muzzle {}`, version ranges, `assertInverse.set(true)`,
   or module wiring affecting muzzle), run the relevant module's `:muzzle` task:

   ```
   ./gradlew :<module-path>:muzzle
   ```

   This is mandatory, not optional — muzzle failures indicate the change is incorrect.
   If a muzzle task fails:
   1. Diagnose the root cause. Determine whether the failure is caused by a cleanup fix
      applied in Phase 3 (e.g., an `assertInverse.set(true)` that was added but the
      instrumentation actually passes on versions outside the declared range).
   2. If the failure is caused by a cleanup fix and a correct alternative fix is obvious,
      apply it and re-run. Repeat at most **three times** per failing fix.
   3. If the failure cannot be resolved after three attempts, or if the only correct
      resolution is to revert the cleanup fix, **undo only that cleanup fix**,
      preserving pre-existing changes and unrelated fixes, and record the item as
      `Needs Manual Fix` in the final output with a note explaining the muzzle failure.
   4. After reverting, re-run the `:muzzle` task to confirm the revert restored a green
      build. Never commit code that fails muzzle validation.

   Do not move on to step 3 until every required `:muzzle` run from this step, including
   any re-runs after fixes or reverts, has fully completed and you have observed the final
   exit status for each run.

3. **Last, after all validation is done**, run `./gradlew spotlessApply` to fix formatting
   across all modified files.
   `spotlessApply` must be the final build command — never run it before tests or muzzle.
   Before running it, confirm that no earlier Gradle validation command is still running.

   Do not move on to Phase 5 until `spotlessApply` has fully completed and you have
   observed its final exit status.

### Phase 5: Finalize and report

Do not begin Phase 5 until Phase 4 is fully closed out.

1. The workflow post-step owns the substantive-diff check and undoing whitespace-only cleanup. Do not run that check yourself. Report your semantic findings and leave cleanup changes available to the controller.
2. Leave all changes uncommitted. Do not run `git commit`, do not pass
   `--author`, and do not change git `user.name` or `user.email`. The caller
   exports the working-tree diff and creates the commit after this session.
3. Produce the final output in the format requested by the caller.

The caller must define the final output format or schema. Follow that request exactly:

- Do **not** add headings, commentary, or fallback prose unless the caller asks for them.
- Preserve the recorded per-change reasons in whatever output format the caller requested.
