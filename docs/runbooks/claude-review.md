# Claude review (on demand)

**Mode:** Advisory. A Claude review never approves, blocks or merges a pull request, and it does
not replace maintainer approval or the [review loop](pr-review-correction-loop.md).

## Use

```bash
gh workflow run claude-review.yml --ref main -f pr=<number>
```

- Request it once per head, when the pull request is ready for review. Every run uses the
  maintainer's Claude subscription quota.
- Use it first for changes to protocols, command routing, auth, audit or persistence, and when
  CodeRabbit or another reviewer is rate limited.
- The result is one `COMMENT` review by `github-actions[bot]`, bound to the reviewed commit.
  Findings on changed lines are inline threads; the others are in the review body, so read both.
- A green run alone is not a review. If the head moved during the run, nothing is posted.
- Only open pull requests from this repository with at most 300 changed files are reviewed.

## Setup (maintainer, once)

The workflow needs the repository secret `CLAUDE_CODE_OAUTH_TOKEN`. In a normal terminal, not in
an agent session, so that the token does not end up in a transcript:

```bash
claude setup-token
gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo qnbs/Nexus-HEMS-Dash
```

The second command asks for the token; do not pass it as an argument. `workflow_dispatch` works
only after the workflow file is on `main`.

## Security model

| Boundary | Control |
| --- | --- |
| Trigger | `workflow_dispatch` only, which needs write access; the job runs only from `main` |
| Pull request content | Fetched through the API as data; never checked out or executed |
| Claude | `Read`, `Grep` and `Glob` only, with a read-only job token |
| Posting | Separate job without the Claude token; validates, escapes and bounds the findings |
| Provenance | Review pinned to the head SHA, plus a receipt artifact of the same run |

`scripts/claude-review-workflow.test.mjs` pins these controls. Changing one needs maintainer review.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Review` step fails at once | Secret missing or expired: repeat the setup |
| `Extract the structured review` fails | Claude hit its turn or quota limit: check the run, retry later |
| Run is green but no review exists | The head moved or the pull request was closed: dispatch again |
| A re-run posts no second review | Intended: one run posts at most one review per head. Dispatch a new run for another one |
