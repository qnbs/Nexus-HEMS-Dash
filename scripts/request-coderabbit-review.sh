#!/usr/bin/env bash
# Request a CodeRabbit review on a pull request from a person's `gh` session.
#
# Use it once, when the pull request is finished: later pushes start no review.
# CodeRabbit ignores comments posted by `github-actions`, so workflow dispatch
# cannot substitute for a maintainer comment.
#
# Usage:
#   ./scripts/request-coderabbit-review.sh <pr-number>
#   ./scripts/request-coderabbit-review.sh 266

set -euo pipefail

PR_NUMBER="${1:-}"
if [[ -z "$PR_NUMBER" ]]; then
  echo "Usage: $0 <pr-number>" >&2
  exit 1
fi

if gh pr comment "$PR_NUMBER" --body "@coderabbitai review"; then
  echo "Posted @coderabbitai review on PR #${PR_NUMBER}."
  exit 0
fi

echo "gh pr comment failed (agent token or missing permission)." >&2
echo "Ask a maintainer to post '@coderabbitai review' on PR #${PR_NUMBER}." >&2
echo "Do not fall back to coderabbit-rereview.yml: CodeRabbit ignores github-actions requests." >&2
exit 1
