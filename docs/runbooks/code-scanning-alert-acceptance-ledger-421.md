# Code scanning alert acceptance ledger (#421)

Live-reconciled disposition table for **Wave B–G**. Do not mark an alert **Fixed** until a **fresh accepted scan** on `main` confirms closure (or the owner documents a narrow exception).

**Last reconciled:** 2026-12-21 against `main` @ `8fbf35f381674fc370efed1c62c883b6e91c5513` (pre-#489 merge) via authenticated `GET /repos/qnbs/Nexus-HEMS-Dash/code-scanning/alerts?state=open&per_page=100`.

## Open Code-Scanning Alerts (13 total)

| alert_id | tool | rule | severity | location | root_cause / evidence | mitigation_or_disposition | tracking | github_state |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 289 | Semgrep OSS | `possible-nginx-h2c-smuggling` | warning | `apps/web/nginx.conf:109` | False positive: `/ws` already enforces `if ($http_upgrade !~* "^websocket$") { return 400; }` and hardcodes `proxy_set_header Upgrade "websocket";` | Compensating control already active in source; narrow exception pending maintainer UI dismissal | #421 | open |
| 276 | CodeQL | `js/http-to-file-access` | medium | `apps/api/src/data/command-audit.ts:56` | `AUDIT_PATH` is a hardcoded constant (`join(__dirname, '../../data', 'command-audit.ndjson')`); only serialized audit entries are appended | No user-controlled path; retain append-only NDJSON audit log | #421 / #442 | open |
| 247 | CodeQL | `js/http-to-file-access` | medium | `apps/api/src/protocols/evcc/EvccAdapter.ts:396` | `DEAD_LETTER_QUEUE_PATH` is a hardcoded constant inside `API_RUNTIME_DIR`; only serialized DLQ entries are appended | No user-controlled path; retain bounded DLQ logging | #421 | open |
| 245 | CodeQL | `js/client-side-request-forgery` | medium | `apps/web/src/core/adapter-worker.ts:354` | `fetchSunSpecModel()` enforces `isAllowedUrl(modelUrl)`, `redirect: 'error'`, and literal `SUNSPEC_MODELS` (`inverter`, `battery`, `meter`) allowlist | Hardened URL validation + literal allowlist already active | #421 | open |
| 264 | Trivy | `KSV-0021` | low | `templates/deployment-frontend.yaml:42` | `securityContext.runAsGroup` is `101` (nginx-unprivileged UID/GID); raising blindly breaks `/var/cache/nginx` ownership | Known `nginx-unprivileged` constraint; document before any UID/GID change | #424 | open |
| 263 | Trivy | `KSV-0020` | low | `templates/deployment-frontend.yaml:42` | `securityContext.runAsUser` is `101` (nginx-unprivileged UID/GID); raising blindly breaks `/var/cache/nginx` ownership | Known `nginx-unprivileged` constraint; document before any UID/GID change | #424 | open |
| 181 | Trivy | `KSV-0125` | medium | `helm/nexus-hems/templates/deployment-server.yaml:46` | Unrendered Helm template static scan | Render-time contract verified by `scripts/verify-helm-trusted-registries.mjs` | #424 | open |
| 180 | Trivy | `KSV-0125` | medium | `helm/nexus-hems/templates/deployment-frontend.yaml:42` | Unrendered Helm template static scan | Render-time contract verified by `scripts/verify-helm-trusted-registries.mjs` | #424 | open |
| 265 | Scorecard | `SASTID` | medium | repository | Score 8/10 (`17/29` recent commits checked by SAST) | Improves naturally as PRs pass CodeQL/Semgrep gates | #421 | open |
| 20 | Scorecard | `VulnerabilitiesID` | high | repository | Score 0/10 (30 OSV advisories, primarily dev/build transitive; prod `pnpm audit --prod` clean) | Tracked under dependency remediation queue | #430 / #393 | open |
| 17 | Scorecard | `CodeReviewID` | high | repository | Score 9/10 (`20/21` approved changesets) | Governance / ruleset tightening | #390 / #425 | open |
| 16 | Scorecard | `CIIBestPracticesID` | low | repository | Score 2/10 (badge status `InProgress`) | External OpenSSF Best Practices badge maintenance | #425 | open |
| 7 | Scorecard | `BranchProtectionID` | high | repository | Score 4/10 (admin enforcement, stale review dismissal, approvers, codeowners, last-push approval disabled on `main`) | Maintainer GitHub ruleset decision | #390 / #425 | open |

## Summary Inventory (2026-12-21)

| Tool / Surface | Open Count | Notes |
| --- | --- | --- |
| Semgrep OSS | **1** | `#289` warning (mitigated in `apps/web/nginx.conf`) |
| CodeQL | **3** | `#276`, `#247`, `#245` medium (all mitigated in source) |
| Trivy | **4** | `#180`, `#181` medium (`KSV-0125`); `#263`, `#264` low (`KSV-0020/0021`) |
| OpenSSF Scorecard | **5** | `#7`, `#16`, `#17`, `#20`, `#265` |
| **Total Code Scanning** | **13** | Down from 37 reported on 2026-11-04 |
| Dependabot alerts (separate surface) | **29** | 23 high, 6 moderate (reported by git push hook; dev/tooling transitive) |

## Verification & Governance Notes

- Authenticated `gh api` access to `code-scanning/alerts` is active (supersedes the 2026-11-05 note of `403`).
- Optional post-push ingest check: `scripts/verify-code-scanning-workflow-health.mjs` (manual; not part of Security Full gate).
- Update rows as fixes or maintainer-approved UI dismissals land; never auto-dismiss from green CI alone.
