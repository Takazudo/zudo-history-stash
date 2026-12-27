---
name: l-release
description: Prepare a reviewed stable release of all three packages on latest.
disable-model-invocation: true
---

# Release a frozen round

First enforce AGENTS.md owner restrictions, including #183 and #224. Explicit mode authorizes preparation only. Require independent approval and explicit authorization separately for merge, deployment impact, tag and GitHub release. Never infer these from labels, markers or a branch name. No continuous polling.

Before changing anything verify origin, clean current main, permissions, remote branches, open and merged PRs, tag and release runs, npm state, deployments and unfinished ledger rows. Resume existing work through l-release-recover before any new round. Record repository, main M, develop D, last verified delivery SHA and version for each destination, owner, permissions, planned scope, PR, candidate head H, checks, accepted SHA A and separate result URLs in the release PR. Stop on missing evidence or active conflicting work.

Claim the whole repository destination set via GitHub create-ref POST (refs/heads/release/latest from M, never update an existing claim). Only the successful creator writes. On contention or uncertain response read the ref and ledger and coalesce, never take over. Retain the claim through verification and sync, including via the unresolved ledger if auto-delete is enabled. Use scripts/agent-workflows/release.mjs as the decision contract. Check remote state at every boundary.

For package delivery use the exported acquire, freeze, authorize and next functions. Supply acquire with remote active/read/create adapters. Create means `gh api --method POST repos/Takazudo/zudo-history-stash/git/refs -f ref=refs/heads/release/latest -f sha="$M"`. For authorize capture independent freeze snapshots of the candidate, owner approval and current checks as in contract.test.mjs. Include all applicable additional checks, deployment destinations and approved scope in the candidate. Keep develop frozen at D. Refresh live main, PR head and candidate tree from GitHub, never from an approval. Store the returned round. On recovery freeze the reconstructed remote facts and revalidate. Pass next the round, accepted merge facts, three package rows, GitHub metadata completion and sync completion. Its result identifies the next missing step, never grants permission to publish.

## What it does

Prepare, publish, and verify one stable release of all three npm packages from `main`, using the release
commands dispatched by [`scripts/release.sh`](../../../scripts/release.sh), the implementations in
[`scripts/release/`](../../../scripts/release/), and the tag-triggered
[`release.yml`](../../../.github/workflows/release.yml) workflow. Treat publishing and tag pushes as
irreversible operations: stop at every blocking condition below, but continue through advisory
output after surfacing it.

## Auto-proceed vs block

Classify the invocation before changing files or pushing anything. `<mode>` below means the single
argument supplied to this skill and must be `major`, `minor`, `patch`, or an explicit, strictly
greater plain SemVer `X.Y.Z` with no prerelease or build suffix.

| Situation                                                                                                                                               | Action                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| The user deliberately invoked `/l-release <mode>` on a cold start, the tree is clean, and the requested mode does not conflict with commit history | **Auto-proceed.** State the requested mode and begin the ordered steps.                                      |
| A `feat!` subject or `BREAKING CHANGE` body exists in the unreleased commits, but `<mode>` is `patch`                                                   | **Block for confirmation.** Show the breaking commits and ask whether to use `major` or an explicit version. |
| `pnpm release:check` reports a resume candidate whose SHA is not the current `HEAD`                                                                     | **Block for confirmation.** Show both SHAs; do not tag either revision.                                      |
| The working tree is dirty at the start or when a guarded command requires it clean                                                                      | **Block for confirmation.** Show `git status --short`; do not discard, stash, or include unrelated work.     |
| The request was only a loosely inferred phrase such as “we should release soon,” rather than a deliberate invocation with an explicit mode              | **Block for confirmation.** Ask for exactly one release mode or explicit version.                            |
| `pnpm release:verify` reports historical dist-tag warnings, while `latest` points to the new version and no other tag points to it                      | **Surface and proceed.** Include the warnings in the final report; they are advisory.                        |
| `pnpm release:check` reports a resume candidate at the current `HEAD`, and the committed release diff is valid                                          | **Surface and proceed.** Use recovery to verify prior gates and resume incomplete steps only. |

Any unlisted error is blocking. Explain the failed command and preserve the repository state for
recovery. Never interpret silence, a guessed version, or an ambiguous resume as approval.

## Ordered steps

Run from the repository root on `main`.

1. **Preflight and history.** Run:

   ```bash
   pnpm release:check
   ```

   This checks GitHub authentication, fetches tags, requires a clean `main`, prints the current
   version, groups commits since the latest `v*` tag (or from the root commit for the first
   release), marks breaking commits, and reports a possible resume. Apply the decision table before
   continuing.

   If no resume, claim after preflight. Fetch and check out the claimed branch at M. Show git log M..D and git diff M...D using the captured SHAs. Stop on extras outside a narrow authorization. Merge only D with git merge --no-ff "$D". Later develop commits stay out. Run l-release-audit before and after changes, inspect combined history including breaking changes and repair missing guides and notes on this branch in separate reviewed commits before the atomic bump. For no package impact skip steps 2–8 and 10–13, retain all applicable validation, PR, site verification and sync.

2. **Propose the target.** Choose by combined compatibility. From the current version, `<mode>`, and grouped commit list, propose
   `X.Y.Z`. Show the proposed version and the full grouped list to the user. An explicit `X.Y.Z`
   remains subject to the history-conflict rule and must be strictly greater than the current
   version. Set shell variables for later commands:

   ```bash
   MODE="$ARGUMENTS"
   VERSION=X.Y.Z
   TAG="v$VERSION"
   ```

3. **Write the six bilingual changelog source pages.** Create or update exactly these pages for
   `$VERSION`:

   ```text
   doc/src/content/docs/changelog/core/$VERSION.mdx
   doc/src/content/docs/changelog/client/$VERSION.mdx
   doc/src/content/docs/changelog/ui/$VERSION.mdx
   doc/src/content/docs-ja/changelog/core/$VERSION.mdx
   doc/src/content/docs-ja/changelog/client/$VERSION.mdx
   doc/src/content/docs-ja/changelog/ui/$VERSION.mdx
   ```

   Reuse the six migrated `0.1.0.mdx` pages for the first release. English is the source for the
   generated package changelogs; Japanese is an equal site source. Keep the locale twins aligned in
   structure and frontmatter, use `Released: YYYY-MM-DD` in English and `リリース日: YYYY-MM-DD`
   in Japanese, and describe each package's user-visible changes rather than merely copying commit
   subjects. Format the six source pages, run the locale-parity check, and inspect both languages.
   Never edit `packages/*/CHANGELOG.md` by hand. The pre-commit formatter hook is likewise kept off
   those files by the root `.mdx-formatter-ignore` guard passed via `--ignore-path`;
   `.mdx-formatter.json`'s `exclude` alone does not cover literal file paths, so a release operator
   who sees `format-mdx` run over a staged changelog batch knows the generated bytes are unmodified.

   ```bash
   pnpm --filter zudo-history-stash-doc format:md
   pnpm --filter zudo-history-stash-doc check:locale-parity
   ```

4. **Build the Docs site and generated changelogs.** Run:

   ```bash
   pnpm build:doc
   ```

   This is the normal writer for all three package changelogs. Inspect the generated bracket
   heading for `$VERSION` in each output before continuing.

5. **Bump the six version-bearing files and regenerate the OpenAPI artifact.** The generated
   document's `info.version` is intentionally pinned to the core package version, so it is part of
   the atomic release diff. Run the requested mode or explicit version exactly:

   ```bash
   pnpm release:bump "$MODE"
   ```

   The command updates all three package manifests and all three exported `VERSION` constants, regenerates
   `docs/openapi.json`, installs dependencies, and stops if the lockfile changes. Do not hand-edit
   these six version values or the generated OpenAPI artifact.

6. **Gate before committing.** Run all checks after the changelog and version changes and before
   creating the release commit:

   ```bash
   pnpm release:gate
   pnpm format:check
   pnpm format:md:check
   ```

   Fix only release-scope failures, then rerun all three commands. The gate builds, inspects, installs,
   and dry-runs publication of the package tarballs; it does not publish.

7. **Create one atomic release commit.** Stage exactly these sixteen paths and commit once:

   ```bash
   git add packages/core/package.json packages/client/package.json packages/ui/package.json \
     packages/core/src/index.ts packages/client/src/index.ts packages/ui/src/index.ts \
     doc/src/content/docs/changelog/core/$VERSION.mdx \
     doc/src/content/docs/changelog/client/$VERSION.mdx \
     doc/src/content/docs/changelog/ui/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/core/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/client/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/ui/$VERSION.mdx \
     packages/core/CHANGELOG.md packages/client/CHANGELOG.md packages/ui/CHANGELOG.md \
     docs/openapi.json
   git commit -m "chore(release): bump to v$VERSION"
   ```

   The staging allowlist is exact (sixteen paths total), even when reused clean source pages do not
   appear in the resulting diff.

   Lefthook may reformat and re-stage Markdown. Do not use `--amend`.

8. **Inspect the committed diff.** Run:

   ```bash
   git status --short
   git diff --name-only HEAD^ HEAD
   git diff --check HEAD^ HEAD
   git show --stat --oneline HEAD
   git diff HEAD^ HEAD -- packages/core/package.json packages/client/package.json packages/ui/package.json \
     packages/core/src/index.ts packages/client/src/index.ts packages/ui/src/index.ts \
     doc/src/content/docs/changelog/core/$VERSION.mdx \
     doc/src/content/docs/changelog/client/$VERSION.mdx \
     doc/src/content/docs/changelog/ui/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/core/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/client/$VERSION.mdx \
     doc/src/content/docs-ja/changelog/ui/$VERSION.mdx \
     packages/core/CHANGELOG.md packages/client/CHANGELOG.md packages/ui/CHANGELOG.md \
     docs/openapi.json
   ```

   Require an empty status and no path outside the sixteen-path staging allowlist. Clean reused
   source pages need not appear in the commit diff. Confirm all six versions and
   `docs/openapi.json`'s `info.version` equal `X.Y.Z`, all release artifacts and source updates that
   apply are present, each generated changelog has exactly one bracket heading for it, older
   sections are unchanged, and no hook touched another file. If any other path changed, stop; do
   not push.

9. **Review and integrate.** Run pnpm b4push, pnpm b4push:doc, pnpm release:test and pnpm release:gate. Push only release/latest and open a PR to main. Re-audit the full candidate including bot commits. Record exact M, D, H, candidate tree, version and all destinations with owner approval. Require successful current Build and check, Playwright e2e, Production dependency audit, every required rule and applicable actionlint and Build and check documentation. Reject missing, cancelled, stale or skipped checks. Recheck base and head immediately before normal merge. On any change invalidate approvals and checks, rebuild from current main with the same frozen D and repeat review. Never squash or rebase.

   Verify the accepted main SHA A has parents M and H, the reviewed tree, unchanged origin/main and green push gates. On clean main at A inspect each triggered deployment (docs, viewer, stash), URL and changed-path smoke. Stop on skipped required delivery or a moved tip. Recheck owner authorization and run pnpm release:tag --dry-run first.

10. **Create and push the guarded tag.** Run:

   ```bash
   pnpm release:tag
   ```

   This creates `vX.Y.Z` at `HEAD` only after CI succeeds and pushes the tag to `origin`. The tag
   push starts `release.yml`.

11. **Watch the tag's release workflow.** Resolve the run by workflow, push event, and tagged
    commit, then watch that exact run:

    ```bash
    gh run list --workflow release.yml --event push --commit "$A" --branch "$TAG"
    # Select exactly the verified tag run, then inspect its jobs once.
    gh run view "$RUN_ID"
    ```

    Do not create the GitHub release until this run succeeds. The workflow publishes core first,
    waits for it to become visible, publishes client, waits for it, and then publishes UI;
    exact-version safeguards make reruns idempotent.

12. **Create release notes and the GitHub release.** Extract only this version's core changelog
    body into a temporary file, inspect it, then create the release:

    ```bash
    NOTES_FILE="$(mktemp)"
    trap 'rm -f -- "$NOTES_FILE"' EXIT
    awk -v heading="## [$VERSION] - " '
      index($0, heading) == 1 { in_section = 1; next }
      in_section && index($0, "## [") == 1 { exit }
      in_section {
        print
        if ($0 ~ /[^[:space:]]/) has_content = 1
      }
      END { if (!in_section || !has_content) exit 1 }
    ' packages/core/CHANGELOG.md >"$NOTES_FILE"
    gh release create "$TAG" --verify-tag --title "$TAG" --notes-file "$NOTES_FILE"
    ```

    The extracted notes must contain only the intended `X.Y.Z` section body. Remove the temporary
    file after the release is created.

13. **Verify npm and report.** Run:

    ```bash
    pnpm release:verify
    npm dist-tag ls @takazudo/zudo-history-stash-core
    npm dist-tag ls @takazudo/zudo-history-stash
    npm dist-tag ls @takazudo/zudo-history-stash-ui
    gh release view "$TAG" --json url --jq .url
    ```

    Report the core, client, and UI versions, all three complete `npm dist-tag ls` outputs, any historical
    dist-tag warnings, the workflow result, and the GitHub release URL. For each verify integrity and provenance against A, workflow and tag, latest and packed consumer smoke. Record separate verified or blocked ledger rows before closing.

## Sync and recovery

After all applicable deliveries open a normal main-to-current-develop sync PR preserving concurrent work. Require fresh green checks, review and authorization. Verify ancestry after merge. Record sync separately. Retire only the completed owned claim. On interruption stop and use l-release-recover with PR, run or version. Never retry a publish on unknown state.

## Rules

- Latest-only: never a `next` dist-tag. Use no prerelease modes or versions; publish stable plain
  SemVer through `latest` only.
- Never use `--amend` and never force-push.
- Never run `npm unpublish`.
- Never set `RELEASE_TEST_MODE`; it exists only for automated validation of release tooling on
  non-`main` branches.
- Never publish manually with `npm publish` or `pnpm publish`; the tag-triggered workflow owns
  publication.
- Never delete, recreate, or move a pushed release tag.
