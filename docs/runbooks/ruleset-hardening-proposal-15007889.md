# Main rules and squash merges (#390)

[Ruleset 15007889](https://github.com/qnbs/Nexus-HEMS-Dash/rules/15007889) applies to the default branch. Version 63734968 requires signed commits, a PR, resolved conversations, an up-to-date branch, [three Actions checks](pr-status-checks.md) and CodeQL protection for critical security alerts and standard errors. It blocks creation, deletion and force pushes.

## What happened on #474

The [incident record](https://github.com/qnbs/Nexus-HEMS-Dash/issues/390#issuecomment-7885668766) links the saved versions and rule suite. The prior `update` rule required a bypass even for compliant PRs. The ordinary SHA-bound REST squash succeeded through an existing bypass. Only `update` failed. GitHub accepted all three CodeQL analyses. The timeline shows the pending auto-squash request but exposes no scheduler trace.

One admin was listed on December 20, 2026. GitHub requires zero approving reviews. Explicit maintainer authorization and review quiescence remain mandatory. Repository roles 2, 4 and 5 and integration 1210556 retain always-bypass access pending ownership and release review. Never rely on those exemptions for routine merges.

## Before merging

1. Complete [the review loop](pr-review-correction-loop.md#7-step-4--exit-criteria-ready-to-merge). Record the approved head and base, confirm the base is current, and inspect any existing auto-merge request. A head change invalidates the review. Stop a pending request if the head changes or new findings arrive.
2. Check the effective policy and the actual check publishers. Use a full SHA from the reviewed evidence.

```bash
set -euo pipefail
repo=qnbs/Nexus-HEMS-Dash
read -rp 'PR number to verify > ' pr
read -rp 'Full reviewed head SHA > ' head
[[ "$pr" =~ ^[1-9][0-9]*$ && "$head" =~ ^[0-9a-f]{40}$ ]] || exit 1
gh api --paginate "repos/$repo/rules/branches/main?per_page=100" |
  jq -se 'add | select(type == "array" and length > 0)' | jq -e -f .github/scripts/main-rules.jq
current=$(gh pr view "$pr" --repo "$repo" --json headRefOid,baseRefOid,baseRefName,isDraft,mergeable,mergeStateStatus,autoMergeRequest)
jq -e --arg head "$head" 'select(.headRefOid == $head and .baseRefName == "main" and .isDraft == false)' <<< "$current"
gh pr checks "$pr" --repo "$repo" --required
gh api --paginate "repos/$repo/commits/$head/check-runs?per_page=100" --jq '.check_runs[] | [.name,.app.id,.conclusion]'
```

3. Stop on conflicts, a stale base, missing checks, pending reviews or an unexplained block. Check classic protection, all effective rules, indexed CodeQL analyses for the current PR merge ref, and review requirements. Never retry a blocked merge via a more privileged API. A 403 leaves evidence unavailable.
4. After authorization and all gates, use **one** command. With auto-merge enabled, use `gh pr merge "$pr" --repo "$repo" --squash --auto --match-head-commit "$head"`. The CLI may merge immediately when eligible. For an explicitly authorized immediate squash use `gh pr merge "$pr" --repo "$repo" --squash --match-head-commit "$head"`. Never use an admin override. A pending request is incomplete. Check the timeline and final head.

## Verify the result

- Match the merged PR head, base and merge commit. Require a verified signature, expected parent and identical Git trees for the current reviewed head and squash.
- Find the main rule suite by `after_sha` via `gh api --paginate "repos/$repo/rulesets/rule-suites?ref=refs%2Fheads%2Fmain&rule_suite_result=all&per_page=100"`. Inspect `repos/$repo/rulesets/rule-suites/$id`. Require `pass` and inspect each evaluation. Record any bypass in #390 immediately.
- Verify CI, Security Full, CodeQL ingestion, SBOM, image signing and attestations on the merge SHA. Check Deploy and the published `build-info.json`. Track scheduled freshness separately.

## Recovery

Before a change, export the ruleset and compare its writable fields to the latest history version. Version 48317951 is the pre-incident backup. Retrieve it through `repos/$repo/rulesets/15007889/history/48317951` under `.state`. With explicit authorization, restore only the intended fields after comparing the current version and then verify the effective rules again. Restoring `update` would reintroduce the block.

## Actions policy — `pull_request_target` (2026-12-02)

GitHub rulesets can include **Actions policies → Restrict events**. If evaluation fails with *Configure an Actions policy* for `pull_request_target`:

| Approach | When |
| --- | --- |
| **Preferred (repo)** | Use `pull_request` in workflows that do not need base-branch secrets — e.g. `.github/workflows/labeler.yml` (auto-label). |
| **Maintainer-only** | Rules → ruleset **15007889** → **Actions policies** → allow `pull_request_target` for a named workflow (only if fork PR labeling with elevated context is required). See [GitHub guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#managing-github-actions-permissions-for-your-repository). |

Do not re-introduce `pull_request_target` without a documented threat model (untrusted fork code + write token).
