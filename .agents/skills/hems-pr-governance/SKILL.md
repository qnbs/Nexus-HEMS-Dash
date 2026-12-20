---
name: hems-pr-governance
description: Nexus-HEMS PR review quiescence, sequential local validation, signed Conventional Commits, and zero-bypass SHA-bound squash merge workflow. Use whenever preparing commits, opening or updating PRs, addressing CodeRabbit/CodeAnt/Codex review threads, or merging to main.
---

# Nexus-HEMS PR Governance

Canonical authority remains in `CLAUDE.md`, `AGENTS.md`, `docs/runbooks/pr-review-correction-loop.md`, and `docs/runbooks/pr-status-checks.md`. Do not override or duplicate those policies here; follow this operational loop.

## 1. Local Pre-Push Verification (Sequential Only)

Respect the constrained host hardware and cloud-first CI policy (`CLAUDE.md`): run local checks **one at a time**, never in parallel, and offload full test suites, E2E, Lighthouse, Docker builds, and full security scans to hosted GitHub Actions CI.

1. `pnpm type-check` (or package-scoped `tsc --noEmit --incremental false`)
2. `pnpm lint` (or targeted `pnpm exec biome ci <files>` and `pnpm exec eslint <tsx-files>`)
3. Targeted Vitest spec(s) for touched modules only
4. `scripts/check-i18n.sh` whenever `apps/web/src/locales/en.ts` or `de.ts` changed

## 2. Commits and PR Scope

- Use signed Conventional Commits (`git commit -S`) in English only; keep commit body lines ≤ 100 chars and avoid `#<n>` or `word:` patterns mid-body that trip `commitlint` `footer-leading-blank`.
- Stay within the repository commit budget (≤ 15 commits per PR) and keep scope tightly focused on the active issue.
- Request `@codex review` on open PRs when Codex has not reviewed the current head SHA (`.github/workflows/coderabbit-rereview.yml` handles CodeRabbit automatically on non-draft pushes).

## 3. Quiescence Checklist Before Merge

Never merge until **all** of the following hold on the exact current head SHA:

1. All required checks in `.github/scripts/main-rules.jq` (`✅ CI Passed`, `🎭 E2E Tests`, `lighthouse`, CodeQL) are green and `mergeStateStatus == "CLEAN"`.
2. Zero unresolved GitHub GraphQL `reviewThreads` (including nitpicks).
3. Zero unaddressed outside-diff comments from `./scripts/fetch-coderabbit-outside-diff.sh <pr>`.
4. Every review bot (`chatgpt-codex-connector`, `codeant-ai`, `coderabbitai`) has completed on the current head SHA (rate-limited advisory checks are handled per `docs/adr/ADR-027-layered-quality-platforms.md`).

## 4. Merge and Post-Merge Audit

1. Merge only with SHA-bound squash merge (never `--admin`):
   `gh pr merge <pr> --repo qnbs/Nexus-HEMS-Dash --squash --auto --delete-branch --match-head-commit <full-head-sha>`
2. Fast-forward local `main`, delete the local feature branch, and verify:
   - Commit GPG signature (`git log -1 --show-signature`)
   - Exact parent SHA and identical tree (`git rev-parse HEAD^{tree} <pr-head>^{tree}`)
   - Zero rule bypasses for the merged SHA via `gh api --paginate 'repos/qnbs/Nexus-HEMS-Dash/rulesets/rule-suites?ref=refs%2Fheads%2Fmain' --jq '[.[] | select(.after_sha == "<merged-main-sha>")]'` (`result == "pass"`, not `"bypass"`)
3. Verify resulting-`main` push workflows and live Pages `https://qnbs.github.io/Nexus-HEMS-Dash/build-info.json` match the merged `main` SHA, then post a concise English receipt on the tracked GitHub issue.
