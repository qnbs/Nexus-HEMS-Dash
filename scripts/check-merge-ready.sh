#!/usr/bin/env bash
# Read-only merge gate: exits 0 only when the reviewed head may be merged by hand.
# Anything that cannot be read counts as "not ready".
#
# Usage: ./scripts/check-merge-ready.sh <pr-number> <full-reviewed-head-sha>
set -euo pipefail

pr="${1:?PR number required}"
head="${2:?Full reviewed head SHA required}"
repo="${GITHUB_REPOSITORY:-qnbs/Nexus-HEMS-Dash}"
[[ "$pr" =~ ^[1-9][0-9]*$ && "$head" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid PR number or SHA" >&2; exit 2; }
export GH_PAGER=cat PAGER=cat
root="$(cd "$(dirname "$0")/.." && pwd)"
problems=()
block() { problems+=("$1"); }

read_pr() {
  gh pr view "$pr" --repo "$repo" \
    --json state,isDraft,headRefOid,headRefName,baseRefName,mergeStateStatus,autoMergeRequest
}
state=$(read_pr)
field() { jq -r "$1" <<<"$state"; }
[[ $(field .state) == OPEN ]] || block "PR is $(field .state)"
[[ $(field .isDraft) == false ]] || block "PR is a draft"
[[ $(field .baseRefName) == main ]] || block "base is $(field .baseRefName), not main"
[[ $(field .headRefOid) == "$head" ]] || block "head moved to $(field .headRefOid)"
[[ $(field .mergeStateStatus) == CLEAN ]] || block "merge state is $(field .mergeStateStatus)"
[[ $(field .autoMergeRequest) == null ]] || block "auto-merge is armed; disable it"

rules=$(gh api --paginate "repos/$repo/rules/branches/main?per_page=100" | jq -s add)
jq -e -f "$root/.github/scripts/main-rules.jq" <<<"$rules" >/dev/null || block "rules of main are not as expected"

# Every check on the head counts, required or not. Re-runs: only the latest run per app and name.
checks=$(gh api --paginate "repos/$repo/commits/$head/check-runs?per_page=100" --jq '.check_runs[]' |
  jq -s 'group_by([.app.id, .name]) | map(max_by(.id))')
[[ $(jq length <<<"$checks") -gt 0 ]] || block "no checks on this head"
# Assigned first, because `set -e` does not notice a failure inside a process substitution.
open_checks=$(jq -r '.[]
  | select((.conclusion // "pending") | IN("success", "neutral", "skipped") | not)
  | "\(.name): \(.conclusion // .status)"' <<<"$checks")
while IFS= read -r line; do [[ -z $line ]] || block "check $line"; done <<<"$open_checks"
statuses=$(gh api --paginate "repos/$repo/commits/$head/status?per_page=100" --jq '.statuses[]')
open_statuses=$(jq -r '
  select(.state != "success") | "\(.context): \(.state) \(.description // "")"' <<<"$statuses")
while IFS= read -r line; do [[ -z $line ]] || block "status $line"; done <<<"$open_statuses"

# shellcheck disable=SC2016 # GraphQL variables, not shell variables
threads=$(gh api graphql --paginate -F pr="$pr" -f owner="${repo%/*}" -f name="${repo#*/}" -f query='
  query($owner: String!, $name: String!, $pr: Int!, $endCursor: String) {
    repository(owner: $owner, name: $name) { pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $endCursor) {
        nodes { isResolved } pageInfo { hasNextPage endCursor } } } } }' \
  --jq '.data.repository.pullRequest.reviewThreads.nodes[]' | jq -s '[.[] | select(.isResolved | not)] | length')
[[ $threads == 0 ]] || block "$threads unresolved review threads"

reviews=$(gh api --paginate "repos/$repo/pulls/$pr/reviews?per_page=100" --jq '.[]' | jq -s .)
# A change request stays open until the same reviewer approves or it is dismissed, on any commit.
requested=$(jq -r '[.[] | select(.state | IN("APPROVED", "CHANGES_REQUESTED"))]
  | group_by(.user.login) | map(last | select(.state == "CHANGES_REQUESTED") | .user.login)
  | join(", ")' <<<"$reviews")
[[ -z $requested ]] || block "changes requested by $requested"

echo "Reviews of this head: $(jq -r --arg head "$head" '[.[] | select(.commit_id == $head) | "\(.user.login) (\(.state))"] | unique | join(", ") | if . == "" then "none" else . end' <<<"$reviews")"
echo "Read by hand: review bodies with outside-diff findings, PR comments, bots without a review of this head."
jq -r --arg head "$head" '.[] | select(.commit_id == $head and ((.body // "") | test("outside.diff"; "i"))) | "  outside-diff findings: \(.html_url)"' <<<"$reviews"
dependents=$(gh api --paginate -X GET "repos/$repo/pulls" -f state=open -f base="$(field .headRefName)" -F per_page=100 --jq '.[] | "#\(.number)"' | paste -sd' ' -)
[[ -z $dependents ]] || block "open PRs are based on this branch: $dependents"

[[ $(read_pr | jq -cS .) == "$(jq -cS . <<<"$state")" ]] || block "the PR changed during the check; run it again"

if ((${#problems[@]})); then
  printf 'NOT READY  %s\n' "${problems[@]}"
  exit 1
fi
echo "READY  gh pr merge $pr --repo $repo --squash --match-head-commit $head"
