---
name: hems-pr-governance
description: Nexus-HEMS PR review quiescence, sequential local validation, signed Conventional Commits, and zero-bypass SHA-bound squash merge workflow. Use whenever preparing commits, opening or updating PRs, addressing CodeRabbit/CodeAnt/Codex review threads, or merging to main.
---

# Nexus-HEMS PR Governance

Canonical authority remains in `CLAUDE.md`, `AGENTS.md`, `docs/runbooks/pr-review-correction-loop.md`, and `docs/runbooks/pr-status-checks.md`. Do not override or duplicate those policies here; follow this operational loop.

## 1. Local Pre-Push Verification (Sequential Only)

Respect the constrained host hardware and cloud-first CI policy (`CLAUDE.md`): run local checks **one at a time**, never in parallel, and offload full test suites, E2E, Lighthouse, Docker builds, and full security scans to hosted GitHub Actions CI. For docs-only or config-only changes, skip heavy local verification (`CLAUDE.md` rule 6) and rely on hosted CI.

1. `pnpm exec turbo run type-check --concurrency=1` (or package-scoped `pnpm --filter <pkg> exec tsc --noEmit --incremental false`)
2. `pnpm exec turbo run lint --concurrency=1` (or targeted `pnpm exec biome ci <files>` and `pnpm exec eslint <tsx-files>`)
3. Targeted Vitest spec(s) for touched modules only
4. `scripts/check-i18n.sh` whenever `apps/web/src/locales/en.ts` or `de.ts` changed

## 2. Commits and PR Scope

- Use signed Conventional Commits (`git commit -S`) in English only; keep commit body lines ≤ 100 chars and avoid `#<n>` or `word:` patterns mid-body that trip `commitlint` `footer-leading-blank`.
- Stay within the repository commit budget (≤ 15 commits per PR) and keep scope tightly focused on the active issue.
- Request `@codex review` on open PRs when Codex has not reviewed the current head SHA. Request CodeRabbit once, when the PR is finished: `gh pr comment <num> --body "@coderabbitai review"`.

## 3. Quiescence Checklist Before Merge

Never merge until **all** of the following hold on the exact current head SHA:

1. Explicit maintainer approval / merge authorization is present (`AGENTS.md`).
2. All required checks in `.github/scripts/main-rules.jq` (`✅ CI Passed`, `🎭 E2E Tests`, `lighthouse`, CodeQL) are green and `mergeStateStatus == "CLEAN"`.
3. Zero unresolved GitHub GraphQL `reviewThreads` (including nitpicks).
4. Zero unaddressed outside-diff comments from `./scripts/fetch-coderabbit-outside-diff.sh <pr>`.
5. Every check on the head has finished without failure, advisory checks included.
6. Every review bot that runs on every push (`chatgpt-codex-connector`, `codeant-ai`) has completed on the current head SHA, and `coderabbitai` has completed its final requested review (small fixes from that final review need no further request; permanently blocked reviews are handled per `docs/runbooks/pr-review-correction-loop.md` §1.1 and `docs/adr/ADR-027-layered-quality-platforms.md`).

## 4. Merge and Post-Merge Audit

1. Verify effective branch rules via `.github/scripts/main-rules.jq` and follow the zero-bypass merge procedure in `docs/runbooks/pr-review-correction-loop.md` (omitting `--admin` alone does not prevent a privileged bypass if required gates are unmet), then merge by hand. Never use GitHub auto-merge:
   - `./scripts/check-merge-ready.sh <pr> <full-head-sha>` must report `READY`. It only reads and rejects anything it cannot verify. Read the review bodies and PR comments it points to.
   - Run the printed command directly afterwards: `gh pr merge <pr> --repo qnbs/Nexus-HEMS-Dash --squash --match-head-commit <full-head-sha>`
   - If the head changes, start again with the new head.
2. Capture the PR's actual squash commit (`MERGE_SHA=$(gh pr view <pr> --repo qnbs/Nexus-HEMS-Dash --json mergeCommit --jq .mergeCommit.oid)`), fast-forward local `main`, and audit `$MERGE_SHA` directly (not `HEAD`):
   - Commit GPG signature (`git log -1 --show-signature "$MERGE_SHA"`)
   - Exact parent SHA and identical tree (`git rev-parse "${MERGE_SHA}^{tree}" "<pr-head>^{tree}"`)
   - Zero rule bypasses for `$MERGE_SHA` via `gh api --paginate 'repos/qnbs/Nexus-HEMS-Dash/rulesets/rule-suites?ref=refs%2Fheads%2Fmain' | jq -s --arg sha "$MERGE_SHA" 'add | map(select(.after_sha == $sha))'` (`result == "pass"`, not `"bypass"`)
3. Verify resulting-`main` push workflows and live Pages `https://qnbs.github.io/Nexus-HEMS-Dash/build-info.json` match `$MERGE_SHA`, then post a concise English receipt on the tracked GitHub issue.
4. Delete the merged branch, remote and local, only after the audit. Its tip must still be the merged head, and no open PR may be based on it.
