---
name: Module g1c2-code
description: |
  Walks instrumentation modules one-at-a-time, processing exactly one
  module per run. Each successful run's commit is appended to the fixed
  `module-cleanup-wip` branch. When that branch reaches FILE_THRESHOLD
  modified files (or when the unprocessed-module queue empties), the
  finalize job atomically renames wip to `module-cleanup-batch-<run_id>`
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
    - `module-cleanup-wip` branch holds not-yet-PR'd commits. Exists only
      while there is uncommitted work; deleted when promoted to a batch.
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
    branches: [integrated-module-g1c2-20261213-v7]
  status-comment: false
  reaction: none
run-name: Module ${{ inputs.trial_id }}
env:
  GIT_AUTHOR_NAME: github-actions[bot]
  GIT_AUTHOR_EMAIL: 41898282+github-actions[bot]@users.noreply.github.com
  GIT_COMMITTER_NAME: github-actions[bot]
  GIT_COMMITTER_EMAIL: 41898282+github-actions[bot]@users.noreply.github.com

permissions:
  contents: read
  actions: read
  issues: read
  pull-requests: read
  copilot-requests: write

concurrency:
  group: module-cleanup
  cancel-in-progress: false

timeout-minutes: 30

# Disable strict mode so we can opt out of the AWF agent sandbox below.
strict: false

engine:
  id: copilot
  model: auto
  env:
    MODULE_DIR: instrumentation/apache-httpclient/apache-httpclient-4.0/javaagent
    MODULE_SHORT_NAME: apache-httpclient-4.0:javaagent
    GRADLE_USER_HOME: /tmp/gh-aw/agent/module-gradle-home
    JAVA_HOME: ${{ steps.module_java.outputs.path }}
  harness:
    use: integrated_auto_harness.cjs
    max-retries: 0

# Disable the AWF sandbox so copilot-cli connects directly to
# api.githubcopilot.com. The AWF api-proxy in v0.25.40 collapses Copilot
# traffic to a single endpoint, which prevents the CLI from negotiating
# /responses-API routing and blocks newer models like gpt-5.5.
features:
  dangerously-disable-sandbox-agent: true
sandbox:
  agent: false

network:
  allowed:
    - defaults
    - java

tools:
  edit:
  bash: [":*"]

safe-outputs:
  create-issue: false
  threat-detection: false
  noop:
    report-as-issue: false

# No safe-outputs: the finalize job owns PR creation directly via `gh`,
# and memory-branch state is managed by plain git pushes from the finalize
# script. This keeps all post-LLM logic in shell where it can run reliably
# regardless of how the agent session ends.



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
      - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2
        with:
          fetch-depth: 1
          persist-credentials: false
      - name: Check controlled run state
        env:
          TRIAL_ID: ${{ inputs.trial_id }}
          MEMORY_BRANCH: integrated-module-g1c2-v7-${{ inputs.trial_id }}-memory
        run: |
          set -euo pipefail
          case "$TRIAL_ID" in agent-01|agent-02|agent-03|code-01|code-02|code-03) ;; *) echo 'Unexpected trial identity'; exit 1;; esac
          test "$GITHUB_REPOSITORY" = 'mohanad-hafez/opentelemetry-java-checks'
          git ls-remote --exit-code origin "refs/heads/$MEMORY_BRANCH" >/dev/null
      - name: Pick next module
        id: pick
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          MEMORY_BRANCH: integrated-module-g1c2-v7-${{ inputs.trial_id }}-memory
        run: |
          set -euo pipefail
          # processed.txt lives at the root of the memory branch.
          processed=""
          if git fetch origin "$MEMORY_BRANCH" --depth=1 2>/dev/null; then
            processed=$(git show "origin/$MEMORY_BRANCH:processed.txt" 2>/dev/null || true)
          fi
          # Also exclude shorts already in inflight module-cleanup PRs (their
          # bodies list the modules under "## Modules in this batch" as
          # "- " followed by the short wrapped in backticks). Once a PR
          # merges, those shorts also exist in processed.txt so they won't
          # be re-picked.
          inflight=$(gh pr list --repo "$GITHUB_REPOSITORY" \
                       --label "module cleanup" --state open \
                       --json body --jq '.[].body' \
                     | sed -n 's/^- `\([^`]*\)`$/\1/p' || true)
          export REVIEW_PROGRESS="$(printf '%s\n%s\n' "$processed" "$inflight" \
                                    | grep -v '^$' | sort -u)"
          python .github/scripts/module-cleanup/build-cleanup-matrix.py
      - name: Verify frozen module input
        env:
          PICK_HAS_WORK: ${{ steps.pick.outputs.has_work }}
          PICK_MODULE: ${{ steps.pick.outputs.module_dir }}
          PICK_SHORT: ${{ steps.pick.outputs.short_name }}
          PICK_REMAINING: ${{ steps.pick.outputs.queue_remaining }}
        run: |
          set -euo pipefail
          test "$PICK_HAS_WORK" = true
          test "$PICK_MODULE" = instrumentation/apache-httpclient/apache-httpclient-4.0/javaagent
          test "$PICK_SHORT" = apache-httpclient-4.0:javaagent
          test "$PICK_REMAINING" = 0

      - name: Validate selected module directory
        if: steps.pick.outputs.has_work == 'true'
        env:
          MODULE_DIR: ${{ steps.pick.outputs.module_dir }}
        run: python3 .github/scripts/module-cleanup/validate-module-directory.py

  finalize:
    needs:
      - dispatch
      - agent
    if: always() && needs.dispatch.outputs.has_work == 'true'
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      actions: write
    steps:
      - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2
        with:
          fetch-depth: 1
          persist-credentials: true
      - name: Configure git author
        run: .github/scripts/use-cla-approved-bot.sh
      - name: Download agent artifact
        uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8.0.1
        with:
          name: agent
          path: ./agent-artifact
        continue-on-error: true
      - name: Finalize
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          SHORT_NAME: ${{ needs.dispatch.outputs.short_name }}
          AGENT_RESULT: ${{ needs.agent.result }}
          QUEUE_REMAINING: ${{ needs.dispatch.outputs.queue_remaining }}
          ARTIFACT_DIR: ./agent-artifact
          WORKFLOW_FILE: integrated-module-g1c2-code.lock.yml
          EXPERIMENT_BASE: ${{ github.ref_name }}
          MEMORY_BRANCH: integrated-module-g1c2-v7-${{ inputs.trial_id }}-memory
          WIP_BRANCH: integrated-module-g1c2-v7-${{ inputs.trial_id }}-wip
        run: bash .github/scripts/module-cleanup/finalize.sh

if: github.event_name == 'workflow_dispatch' && github.repository == 'mohanad-hafez/opentelemetry-java-checks'

steps:
  - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2
    with:
      persist-credentials: false
  - name: Bind isolated experiment base
    run: |
      set -euo pipefail
      test "$GITHUB_REPOSITORY" = 'mohanad-hafez/opentelemetry-java-checks'
      git update-ref refs/remotes/origin/main "$GITHUB_SHA"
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
  - name: Use CLA approved bot
    run: .github/scripts/use-cla-approved-bot.sh

post-steps:
  - name: Record source export handoff
    if: always() && steps.redact_secrets.outcome == 'success' && steps.validate_recovery_envelopes.outcome == 'success'
    continue-on-error: true
    env:
      EXPECTED_CONTROLLER_SHA: ${{ github.sha }}
      NODE_OPTIONS: ''
      NODE_PATH: ''
    run: |
      node <<'NODE'
      const fs=require('fs'),path=require('path'),crypto=require('crypto'),Module=require('module');
      const file='.github/scripts/module-cleanup/record-export-handoff.cjs';
      if(fs.realpathSync(file)!==path.resolve(fs.realpathSync('.'),file))throw Error('Recorder path changed');
      const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      let bytes;try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.size>100000)throw Error('Recorder type changed');bytes=fs.readFileSync(fd);}finally{fs.closeSync(fd);}
      if(crypto.createHash('sha256').update(bytes).digest('hex')!=='13d71cde5fbc76c0cc433fd215faa10454131225e870ea3ef0455aad4d9919ca')throw Error('Pinned recorder changed');
      const recorder=new Module(file,module);recorder.filename=file;recorder.paths=[];recorder._compile(bytes.toString('utf8'),file);
      recorder.exports.main(process.env.EXPECTED_CONTROLLER_SHA);
      NODE

pre-agent-steps:
  - name: Stage native automatic selector
    run: |-
      node <<'NODE'
      const fs = require('fs'), crypto = require('crypto'), path = require('path');
      const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
      const source = '.github/harnesses/integrated_auto_harness.cjs';
      const dir = path.join(process.env.RUNNER_TEMP, 'gh-aw/actions');
      if (hash(path.join(dir, 'copilot_harness.cjs')) !== 'd2fb9894d0ec0b7ab70880a455491b3a2bfa64fb81f01ed02de0fba3112bb2b6') throw Error('Native runtime changed');
      if (hash(source) !== '02f7b5694a43afaa337ebb85f71f8e254e58dd1ac185f72a71ad9289a22eff36') throw Error('Selector adapter changed');
      fs.copyFileSync(source, path.join(dir, 'integrated_auto_harness.cjs'), fs.constants.COPYFILE_EXCL);
      NODE

  - name: Record configured nonsecret setup data
    run: node .github/scripts/module-cleanup/record-configured-setup.cjs .github/workflows/integrated-module-g1c2-code.md

---

Knowledge files referenced as knowledge/... are in .github/agents/knowledge/. All original cleanup, validation, scope, commit and patch-export requirements below remain in force. The source repository is reproduced on an isolated owned branch. Its original main is represented by the local origin/main ref bound to this experiment base. Do not push or open a PR from the agent.

# Module Cleanup — Single Module

You clean up exactly **one** instrumentation module this run, then export
your commit so the finalize job can roll it into a batched PR.

## Inputs

This run targets a single module. Read its identifiers from the workflow
environment, **not** from a JSON list:

- `<short_name>` is in the `MODULE_SHORT_NAME` environment variable.
- `<module_dir>` is in the `MODULE_DIR` environment variable.

Use these directly via `$MODULE_SHORT_NAME` / `$MODULE_DIR` in any shell
command. Do **not** invent module names or guess directories.

The patch exporter must be the last task/shell action. A native noop completion signal may follow it. Do not edit files or run task commands after export.

## Per-run workflow

Run **inline in this session**. Do **not** spawn background agents,
sub-sessions, or use `Module-cleanup` as a callable tool. The persona
instructions imported into this prompt are yours; execute them yourself.

1. The dispatch job has validated the selected directory against the checked-out workspace. Continue with that module.
2. Apply the imported `module-cleanup` persona's full checklist to
   `$MODULE_DIR`. Reach the persona's commit step. The commit subject must
   match the persona's format: `Cleanup for $MODULE_SHORT_NAME`. If the
   persona reports it had to revert all of its changes (no substantive
   diff remained), proceed to step 3 anyway — "no commit" is a valid
   outcome and finalize handles it.
3. **Final mandatory action** (do not skip even on no-op):

   ```
   bash .github/scripts/module-cleanup/export-cleanup-patch.sh "$MODULE_SHORT_NAME"
   ```

   This writes `/tmp/gh-aw/agent/cleanup.patch` (a `git format-patch` of
   your commit range) so gh-aw's auto-uploader includes it in the
   workflow's `agent` artifact. The finalize job downloads that artifact
   and applies the patch to the `module-cleanup-wip` branch. The script
   is idempotent and exits cleanly with no patch if you produced no
   commit. **Run it exactly once as your last action.** If you do not run
   it, your work is lost.

## What you must NOT do

- Do not run `git push`. The finalize job handles all remote writes.
- Do not call `gh pr create`. The finalize job opens the PR.
- Do not modify `processed.txt` or `failed.txt`. The finalize job owns
  the memory branch.
- Do not spawn background agents, child sessions, or sub-tasks. The
  persona is loaded into this session; execute it inline.
- Do not modify files outside `$MODULE_DIR` unless the persona's
  out-of-module-edit allowance applies to your specific change.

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

## Required Inputs

- Module directory (workspace-relative path), e.g.
  `instrumentation/apache-httpclient/apache-httpclient-4.0/javaagent`.
  This is the single target of the cleanup. Every file under this directory is
  in scope; no other paths are reviewed.

## Knowledge Loading

Always load:

- `docs/contributing/style-guide.md`
- `knowledge/general-rules.md` — review checklist and core rules
- `knowledge/metadata-yaml-format.md` — **MANDATORY** for any instrumentation module

Load other knowledge files only when their scope trigger applies.
Use the **Knowledge File** column in the checklist table.

## Review Checklist and Core Rules

Load `knowledge/general-rules.md` — it contains the review checklist table and all
core rules that apply to every review.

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

## Cleanup Workflow

### Phase 1: Use validated module

The workflow dispatch job has checked existence, directory type and workspace containment and printed the required cleanup announcement. Use MODULE_DIR and continue.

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

### Phase 3: Review and Fix

**Before reviewing source files**: if the module is an instrumentation module, execute the
full `metadata-yaml-format.md` validation procedure on its `metadata.yaml`. This is
mandatory regardless of whether `metadata.yaml` is otherwise being modified.

For each file in scope:

1. Read file content.
2. Apply checklist rules (below).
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

- Safe to fix:
  - import cleanup or direct style-guide conformance
    **Extra step for shared/common modules**: when the modified file resides in a module
    whose directory name contains `-common`, or whose Gradle path ends with `:testing`,
    `:library`, or `:bootstrap`, **first search all sibling modules** under the same
    instrumentation parent for callers of the type or member before applying the fix.
  - normalization of existing `@SuppressWarnings` syntax or placement, but only when it preserves
    or narrows the suppression to the minimal required scope; preserve any accurate explanatory
    comment attached to the suppression instead of deleting it as style noise
  - obvious assertion API migrations (e.g., AssertJ preference) and idiomatic
    simplifications listed in `testing-general-patterns.md` § AssertJ Idiomatic
    Simplifications (e.g., `assertThat(list.size()).isEqualTo(N)` →
    `assertThat(list).hasSize(N)`, sequential `assertThat(list.get(i)).isEqualTo(...)`
    → `assertThat(list).containsExactly(...)`) — but **not** inside `satisfies()`
    lambdas where the lambda parameter is already an `AbstractAssert` (e.g.,
    `AbstractStringAssert`). Calls like `taskId.contains(jobName)` on the assert object are
    already valid AssertJ assertions; do not wrap them in `assertThat(...).isTrue()`
  - AssertJ `.as(...)` descriptions and `.withFailMessage(...)` in tests — remove them
    and prefer direct assertions whose failure output already exposes the unexpected values
  - `@Test` method `throws` clauses — limit them to a single exception type and keep that type as
    specific as possible.
  - deterministic semconv constant handling aligned with repository rules
  - missing test-task wiring patterns with clear canonical form
  - missing `testInstrumentation` cross-version references — when a javaagent module belongs
    to a library family with sibling version modules, it must list all siblings via
    `testInstrumentation`. A sibling is a module under the same grouping directory whose
    directory name shares the **same component prefix** and differs **only in the trailing
    version number** (e.g., `apache-httpclient-2.0` and `apache-httpclient-4.0` are siblings;
    `akka-actor-2.3` and `akka-actor-fork-join-2.5` are **not** — they instrument different
    components). Check `settings.gradle.kts` for sibling `:javaagent` modules under the
    same parent and apply the step-by-step procedure in `gradle-conventions.md`.
    After adding, verify by running the module's tests.
  - missing version comments on `hasClassesNamed()` landmark classes in existing
    `classLoaderMatcher()` overrides, including single-class checks —
    determine each class's **role** (floor vs ceiling) and add the matching comment.
    First check: does a **newer** sibling instrumentation module exist for this library
    (e.g., `mongo-4.0` next to `mongo-3.7`)? If so, look at what the newer module checks
    in *its* `classLoaderMatcher()`. Classes that are present in the newer module's check
    but absent from the current module's check (or vice versa) reveal a version boundary —
    the class was likely added or removed between versions.
    Then determine the comment form for each class:
  **Positive floor class** (proves "at least version X"): look up when the class was
  **introduced** → comment `// added in X.Y`.
  **Positive ceiling class** (proves "not yet version Y"): look up when the class was
  **removed** → comment `// removed in Y.Z` (meaning: its presence here ensures we
  don't match version Y.Z+ where a different module takes over).
  **Negated exclusion class** in `not(hasClassesNamed(...))`: look up when the class was
  **introduced** → comment `// added in Y.Z`, because that first appearance begins the
  excluded version range.
  **Single positive class that provides both bounds**: include both facts in one comment,
  e.g. `// added in X.Y, removed in Y.Z`.
  A ceiling class might have been *introduced* much earlier than the module's target version.
  Do not use `// added in` for a positive ceiling class — that is misleading. The relevant
  fact is when it was **removed**. But for a negated exclusion class, `// added in` is the
  correct form because the class's introduction is exactly what starts excluding newer versions.
  Validate the version in the comment before adding or requesting it. Do not guess the
  version from the module name alone; confirm it with repository or upstream evidence.
  Sources: muzzle `versions.set(...)` ranges, sibling module `classLoaderMatcher()` checks,
  module directory names, existing code comments, Javadoc/release notes.
  Do NOT add a `classLoaderMatcher()` override where one does not already exist —
  this method is only for version-boundary detection when muzzle is insufficient,
  not for optimization (use `TypeInstrumentation.classLoaderOptimization()` instead)
  - redundant `isMethod()` in method matchers inside `transform()` when the matcher already
    names a specific, non-empty method (e.g., `isMethod().and(named("execute"))` →
    `named("execute")`). Do not remove `isMethod()` when the name could be empty —
    `named("")` matches constructors and static initializers.
  - redundant `this.` qualifier on advice class references inside `transform()` — prefer
    `getClass().getName() + "$InnerClassName"`, not `this.getClass().getName() +
    "$InnerClassName"`
  - singleton-to-instance-creation conversion for stateless telemetry interface
    implementations (`TextMapGetter`, `TextMapSetter`, `*AttributesGetter`,
    `AttributesExtractor`, `SpanNameExtractor`, `HttpServerResponseMutator`) — replace
    enum singleton or classical singleton pattern with `new MyImpl()` at each usage site
    and remove the `INSTANCE` field/enum. Do **not** extract a shared instance field;
    inline `new MyImpl()` directly at every call site (the class is tiny, stateless,
    and only called during initialization).
    **Exception — Kotlin `object` declarations**: do **not** convert Kotlin `object`
    declarations to `class`. Kotlin `object` is an idiomatic language-level singleton
    and should be left as-is. This rule targets Java `enum` singletons and static
    `INSTANCE` fields only.
    **Exception — hot paths**: do **not** convert singletons that are used in
    per-request or per-message code paths (e.g., inside `propagator.extract()` or
    `propagator.inject()` called at request time). Keep the singleton `INSTANCE` field
    to avoid allocating on every invocation. Only convert singletons used at
    registration/initialization time (e.g., `Instrumenter` builder chains, `Singletons`
    setup)
  - try-with-resources wrapping most of a test body for an `AutoCloseable` that only
    needs cleanup at test end — convert to `AutoCleanupExtension` with `deferCleanup(...)`.
    Add a `@RegisterExtension static final AutoCleanupExtension cleanup =
    AutoCleanupExtension.create();` field if one does not already exist, then replace
    the try-with-resources with `cleanup.deferCleanup(resource);` and un-indent the body.
    Keep try-with-resources for semantically scoped resources whose lifetime must end
    mid-test (e.g., `Scope` / `Context.makeCurrent()`, `MockedStatic`, short-lived
    readers/writers/streams/response bodies).
    Do not apply this conversion in non-JUnit helper methods, `@BeforeAll`, or shared
    setup code.
  - class-scoped resources created in `@BeforeAll` or other shared setup — prefer
    `AutoCleanupExtension` with `deferAfterAll(...)` over nested `@AfterAll` cleanup
    chains. Do not introduce or keep `AutoCleanupExtension` solely for a single
    `deferAfterAll(...)` call — use a plain `@AfterAll` instead.
  - `hasAttributesSatisfying(...)` calls in test assertions — replace with
    `hasAttributesSatisfyingExactly(...)` because it is more precise (the non-exact
    variant silently ignores unexpected attributes)
  - `hasTotalAttributeCount(...)` paired with `hasAttributesSatisfyingExactly(...)` in
    the same assertion chain — `hasTotalAttributeCount` is redundant because the exact
    variant already validates the complete attribute set; remove it
  - non-empty `hasAttributes(...)` calls in test assertions — replace with
    `hasAttributesSatisfyingExactly(...)` for consistency with the rest of the codebase.
    For non-semconv attribute keys, use inline `AttributeKey` factory methods directly
    in the assertion — `equalTo(longKey("name"), value)`, `equalTo(stringKey("name"), value)`,
    etc. Do **not** extract them into class-level `private static final` constants;
    constants are reserved for semconv keys from the semconv library.
  - zero-attribute test assertions — standardize on `hasTotalAttributeCount(0)`;
    replace `hasAttributesSatisfyingExactly()` and `hasAttributes(Attributes.empty())`
    with this form
  - redundant `if (value != null)` guards around `AttributesBuilder.put()` calls —
    `put` is a no-op for null values, so remove the conditional and pass the value
    directly (same for span, log, and metrics attribute setters).
    Apply this only when the guarded value can be passed through directly to the
    attribute setter. If the null check is guarding a dereference or other derived
    computation, keep the explicit guard instead of rewriting it into a ternary
    expression just to pass `null` to `put()`.
    **Exception**: when the `AttributeKey` is typed as `Long` and the source value is
    `Integer`, the generic overload cannot match (`Integer ≠ Long`), so Java resolves
    to the `int` convenience overload `put(AttributeKey<Long>, int)` via auto-unboxing.
    If the `Integer` is `null`, auto-unboxing causes a `NullPointerException` before
    `put()` is reached — the null guard is **required** in this case. Do not remove it.
    When the value type **matches** the `AttributeKey` type parameter (e.g.,
    `Boolean` → `AttributeKey<Boolean>`, `Long` → `AttributeKey<Long>`), the generic
    `@Nullable T` overload is selected directly, null is safe, and the guard is redundant.
    For example, keep `if (view != null) { attributes.put(KEY, view.getClass().getName()); }`
    as-is; do not rewrite it to `attributes.put(KEY, view == null ? null : view.getClass().getName())`.
  - defensive `if (param == null)` checks on parameters not annotated `@Nullable` —
    these contradict the framework's nullability contract; remove the guard. Conversely,
    add `@Nullable` to a parameter only when `null` is actually passed by callers or an
    upstream contract allows it, and add `@Nullable` to a return type only when the
    method actually returns `null`, instead of adding a null guard in the caller/callee.
    When justifying `@Nullable` on a parameter, cite the concrete null-passing caller or
    upstream contract. Do not justify it merely because the method guards against null.
    For every nullability change you report, explain the concrete runtime null source or
    flow: which caller can pass `null`, which branch returns `null`, or which optional
    value may be absent. Do not use abstract justifications such as "nullable contract"
    unless you also name that concrete null-producing path.
    **Exception — test files**: do not add `@Nullable` in test code.
    Remove any existing `@Nullable` annotations from test files.
    **Exception**: when the method overrides an interface from the upstream OpenTelemetry
    SDK (e.g., `TextMapGetter`, `TextMapSetter`), the interface may declare the parameter
    `@Nullable` even though the annotation is not visible in this repository. Consult
    the upstream nullability contract table in `knowledge/general-rules.md` before
    removing any null check on an overriding method. If the interface declares the
    parameter `@Nullable`, keep the null check and add `@Nullable` to the implementing
    class parameter to match. Conversely, if an implementation is *missing* a null
    check or `@Nullable` annotation for a parameter that is `@Nullable` upstream,
    add both the annotation and the null guard.
    **Exception — pure delegation**: when the entire body of a `TextMapGetter.get()`,
    `TextMapGetter.getAll()`, or `TextMapSetter.set()` override is a single call that
    delegates to another `TextMapGetter` or `TextMapSetter` instance (no carrier-specific
    logic), do **not** add or keep a null guard for `carrier`. The delegate already
    handles `null` per the same contract; the guard is redundant. Only add `@Nullable`
    to the parameter and pass `carrier` through. Remove any existing such guard on a
    pure-delegation method.
  - getter/setter/boolean-getter naming convention violations (`get*`, `set*`, `is*`) and
    other API convention fixes (e.g. missing `@CanIgnoreReturnValue`, wrong method signature)
    in **non-stable modules** (module `gradle.properties` does not contain
    `otel.stable=true`) — apply the deprecation process from `api-deprecation-policy.md`:
    add the correctly named/shaped method with the implementation, deprecate the old method
    to delegate to the new one, and add a `@deprecated` Javadoc tag naming the replacement.
    For stable modules, annotate instead: the fix requires a broader compatibility decision.
    **Exception — javaagent modules**: javaagent modules (Gradle path ends with `:javaagent`,
    including shared `-common` javaagent modules) are bundled into the agent jar and are not
    a public API. Do **not** apply a deprecation cycle; rename or change the API directly
    and update all in-repo callers in the same commit. A deprecation cycle is only required
    for non-stable modules whose artifacts are published for external consumption (e.g.,
    `:library`, `:testing`, `instrumentation-api*`).
- Do not auto-fix (report in the final output instead):
  - missing `testExperimental` task — when experimental flags are set unconditionally
    on all test tasks instead of being isolated in a dedicated task
  - behavior-changing logic without clear intent
  - architecture decisions that require cross-module agreement
  - broad refactors spanning many modules without explicit request
- Never change:
  - literal type suffixes (e.g., `200` → `200L` or vice-versa) — Java widens
    automatically; both forms compile identically and the change is noise
  - non-capturing lambdas or method references as allocation issues; do not flag,
    fix, or justify changes to these as per-call allocations. On HotSpot /
    OpenJDK 8+, these are cached at the call site.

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
   custom test tasks wired into `check`). The second run activates `latestDepTest`, which
   replaces `library` and `testLibrary` dependency versions with `latest.release`.
   This is mandatory, not optional — fixes that break tests must be caught and corrected
   before committing. If a test fails:

   1. Diagnose the root cause. Determine whether the failure is caused by one of the
      cleanup fixes applied in Phase 3.
   2. If the failure is caused by a cleanup fix and a correct alternative fix is obvious,
      apply it and re-run. Repeat at most **three times** per failing fix.
   3. If the failure cannot be resolved after three attempts — or if the only correct
      resolution is to revert the cleanup fix — **revert that specific change**
      (`git checkout -- <file>` for the affected lines) and record the item as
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
   `IllegalAccessError` at runtime inside ByteBuddy advice.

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
   3. If the failure cannot be resolved after three attempts — or if the only correct
      resolution is to revert the cleanup fix — **revert that specific change**
      (`git checkout -- <file>` for the affected lines) and record the item as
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

### Phase 5: Finalize and Report

Do not begin Phase 5 until Phase 4 is fully closed out.

1. **Verify substantive changes remain.** Run `git diff --ignore-all-space --ignore-blank-lines`
   and confirm non-empty output. If the only remaining diffs are whitespace changes — or if
   all cleanup fixes were reverted during validation — **stop here**: reset the working tree
   (`git checkout -- .`), do not commit or push. If any reverted items were recorded as
  `Needs Manual Fix`, emit the final output with those items. Otherwise report
   "No issues found." and exit.
2. Commit all changes in a single commit. The subject line must always be
   `Cleanup for <module>` where `<module>` is the short module name (e.g.,
   `apache-elasticjob-3.0 javaagent`). The body is a bulleted list of changes:

   ```
   git add -A && git commit -m "Cleanup for <module>" -m "- <change 1>
   - <change 2>"
   ```

   Example:

   ```
   Cleanup for alibaba-druid-1.0 javaagent

   - Move collectMetadata system property to withType<Test>().configureEach
   ```

   Create exactly one commit for all fixes — do not commit incrementally.
3. Produce the final output in the format requested by the caller.

The caller must define the final output format or schema. Follow that request exactly:

- Do **not** add headings, commentary, or fallback prose unless the caller asks for them.
- Preserve the recorded per-change reasons in whatever output format the caller requested.
