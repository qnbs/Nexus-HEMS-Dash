# PR Status Checks Runbook

**Purpose:** Document the required and optional status checks for pull requests to `main`, and how to update them.

---

## Enforced main rules

[Ruleset 15007889](ruleset-hardening-proposal-15007889.md) requires these exact contexts from GitHub Actions (app 15368) on an up-to-date branch.

| Context | Workflow |
| --- | --- |
| `✅ CI Passed` | `ci.yml` |
| `🎭 E2E Tests` | `ci.yml` |
| `lighthouse` | `lighthouse.yml` |

CodeQL merge protection separately evaluates critical security findings and standard errors.
The [review procedure](pr-review-correction-loop.md) also requires `Security Gate`, `Lint & Type Check`, `Unit Tests`, `Build`, `Security Fuzz Tests` and configured `chromatic` checks.
For supply-chain remediation, verify the production audit and all three [SBOM and Grype scans](../Supply-Chain-Grype-Policy.md) separately.
The feedback comment summarizes CI, Security Full and Lighthouse CI. Performance Benchmark runs on main or by dispatch.

## Optional / Informational Checks

| Check                          | Workflow                               | Notes                              |
| ------------------------------ | -------------------------------------- | ---------------------------------- |
| `DeepSource: Test coverage`    | DeepSource GitHub App                  | Coverage diff (advisory initially) |
| `CodeAnt AI`                   | CodeAnt.ai GitHub App                  | AI review summary                  |
| `OpenSSF Scorecard`            | `.github/workflows/scorecard.yml`      | Supply-chain score                 |
| `📊 Benchmark Report`          | `.github/workflows/perf-benchmark.yml` | Bundle/dependency/lint timing      |

---

## Updating required checks

Obtain explicit approval and save the current ruleset version before edits. Run the new job on a real PR, verify its exact check name and source app, update the ruleset and `.github/scripts/main-rules.jq`, then confirm the effective rules and post-merge suite. Avoid duplicate classic branch protections.

## Related

- [ci-primary-gate.md](ci-primary-gate.md)
- [security-full-gate.md](security-full-gate.md)
- [../PR-FEEDBACK-PLAYBOOK.md](../PR-FEEDBACK-PLAYBOOK.md)
