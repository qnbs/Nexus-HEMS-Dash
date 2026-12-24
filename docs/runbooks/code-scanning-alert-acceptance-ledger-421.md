# Code scanning alert acceptance ledger (#421)

Live-reconciled disposition table for **Wave B–G**. Do **not** mark an alert **Fixed** or **Closed** until a **fresh accepted scan** on `main` confirms closure (or the owner records an explicit approved exception in GitHub Security). Documented mitigations below are **compensating controls**, not confirmed alert closures.

**Last reconciled:** 2026-12-21 against authenticated `GET /repos/qnbs/Nexus-HEMS-Dash/code-scanning/alerts?state=open&per_page=100` (main HEAD `cec6ff7a`).

## Status 2026-12-24

The table below is the state of 2026-12-21. Since then:

| Alerts | State |
| --- | --- |
| 30 Dependabot alerts | Fixed by #507 and #508, none open |
| 263, 264 (frontend uid and gid) | Fixed by #511, closed with the next scan of `main` |
| 247 (network data written to a file) | Fixed by #504. The same finding at the new place, 291 and 294, was dismissed by decision of the owner |
| 20 (known vulnerabilities) | One advisory left: `zod` 3 in two development tools, no fixed release |
| 245, 289 | Dismissed as false positives by decision of the owner. #520 names the protecting code and covers it with tests |
| 180, 181 | From a deleted workflow. A new scan on 2026-12-24 succeeded but did not replace them. Dismissed by decision of the owner |
| 7, 16 | Need repository settings and the OpenSSF account of the owner |
| 17, 265 | Rise by themselves with new reviewed and scanned commits |

## Open Code-Scanning Alerts (13 total — none confirmed closed)

| alert_id | tool | rule | severity | commit_sha | analysis_key | updated_at | location | root_cause / evidence | compensating_control_or_next_step | exception_status | tracking | reviewer | owner | github_state |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [289](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/289) | Semgrep OSS | `generic.nginx.security.possible-h2c-smuggling.possible-nginx-h2c-smuggling` | warning | `cec6ff7a` | `.github/workflows/security-full.yml:semgrep` | `2026-12-20T17:24:02Z` | `apps/web/nginx.conf:109` | `/ws` already enforces `if ($http_upgrade !~* "^websocket$") { return 400; }` and hardcodes `proxy_set_header Upgrade "websocket";` | Compensating control active in source; alert remains **open** until scanner clears or owner approves dismissal | pending maintainer | #421 | pending | maintainer | open |
| [276](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/276) | CodeQL | `js/http-to-file-access` | medium | `cec6ff7a` | `.github/workflows/codeql.yml:analyze` | `2026-12-19T16:11:22Z` | `apps/api/src/data/command-audit.ts:56` | `AUDIT_PATH` is a hardcoded constant (`join(__dirname, '../../data', 'command-audit.ndjson')`); only serialized audit entries are appended | No user-controlled path; retain append-only NDJSON audit log; alert remains **open** | pending maintainer | #421 / #442 | pending | maintainer | open |
| [247](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/247) | CodeQL | `js/http-to-file-access` | medium | `cec6ff7a` | `.github/workflows/codeql.yml:analyze` | `2026-12-19T16:11:22Z` | `apps/api/src/protocols/evcc/EvccAdapter.ts:396` | `DEAD_LETTER_QUEUE_PATH` is a hardcoded constant inside `API_RUNTIME_DIR`; only serialized DLQ entries are appended | No user-controlled path; retain bounded DLQ logging; alert remains **open** | pending maintainer | #421 | pending | maintainer | open |
| [245](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/245) | CodeQL | `js/client-side-request-forgery` | medium | `cec6ff7a` | `.github/workflows/codeql.yml:analyze` | `2026-12-19T16:11:22Z` | `apps/web/src/core/adapter-worker.ts:354` | `fetchSunSpecModel()` enforces `isAllowedUrl(modelUrl)`, `redirect: 'error'`, and literal `SUNSPEC_MODELS` (`inverter`, `battery`, `meter`) allowlist | Hardened URL check + literal allowlist active; alert remains **open** | pending maintainer | #421 | pending | maintainer | open |
| [264](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/264) | Trivy | `KSV-0021` | low | `cec6ff7a` | `.github/workflows/trivy-code-scanning.yml:trivy-helm-config` | `2026-11-04T20:46:39Z` | `templates/deployment-frontend.yaml:42` | `securityContext.runAsGroup` is `101` (nginx-unprivileged UID/GID); raising blindly breaks `/var/cache/nginx` ownership | Known `nginx-unprivileged` constraint; requires verified cache ownership before changing | pending maintainer | #424 | pending | maintainer | open |
| [263](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/263) | Trivy | `KSV-0020` | low | `cec6ff7a` | `.github/workflows/trivy-code-scanning.yml:trivy-helm-config` | `2026-11-04T20:46:39Z` | `templates/deployment-frontend.yaml:42` | `securityContext.runAsUser` is `101` (nginx-unprivileged UID/GID); raising blindly breaks `/var/cache/nginx` ownership | Known `nginx-unprivileged` constraint; requires verified cache ownership before changing | pending maintainer | #424 | pending | maintainer | open |
| [181](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/181) | Trivy | `KSV-0125` | medium | `a6ca1a77` | `.github/workflows/security-scan.yml:trivy` | `2026-04-14T01:40:31Z` | `helm/nexus-hems/templates/deployment-server.yaml:46` | Stale static template scan from historical workflow `security-scan.yml` | Render-time contract verified by `scripts/verify-helm-trusted-registries.mjs`; alert remains **open** until re-scan or owner disposition | pending maintainer | #424 | pending | maintainer | open |
| [180](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/180) | Trivy | `KSV-0125` | medium | `a6ca1a77` | `.github/workflows/security-scan.yml:trivy` | `2026-04-14T01:40:31Z` | `helm/nexus-hems/templates/deployment-frontend.yaml:42` | Stale static template scan from historical workflow `security-scan.yml` | Render-time contract verified by `scripts/verify-helm-trusted-registries.mjs`; alert remains **open** until re-scan or owner disposition | pending maintainer | #424 | pending | maintainer | open |
| [265](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/265) | Scorecard | `SASTID` | medium | `cec6ff7a` | `.github/workflows/scorecard.yml:scorecard` | `2026-12-20T11:12:20Z` | repository | Score 8/10 (`17/29` recent commits checked by SAST) | Improves as commits flow through CodeQL/Semgrep gates | none (active signal) | #421 | pending | maintainer | open |
| [20](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/20) | Scorecard | `VulnerabilitiesID` | high | `cec6ff7a` | `.github/workflows/scorecard.yml:scorecard` | `2026-11-04T20:46:58Z` | repository | Score 0/10 (30 OSV advisories, primarily dev/build transitive; prod `pnpm audit --prod` clean) | Tracked under dependency remediation queue; not mitigated until OSV count drops | none (active finding) | #430 / #393 | pending | maintainer | open |
| [17](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/17) | Scorecard | `CodeReviewID` | high | `cec6ff7a` | `.github/workflows/scorecard.yml:scorecard` | `2026-11-07T21:13:44Z` | repository | Score 9/10 (`20/21` approved changesets) | Governance / ruleset tightening | none (active policy signal) | #390 / #425 | pending | maintainer | open |
| [16](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/16) | Scorecard | `CIIBestPracticesID` | low | `cec6ff7a` | `.github/workflows/scorecard.yml:scorecard` | `2026-03-16T13:17:53Z` | repository | Score 2/10 (badge status `InProgress`) | External OpenSSF Best Practices badge maintenance | none (active policy signal) | #425 | pending | maintainer | open |
| [7](https://github.com/qnbs/Nexus-HEMS-Dash/security/code-scanning/7) | Scorecard | `BranchProtectionID` | high | `cec6ff7a` | `.github/workflows/scorecard.yml:scorecard` | `2026-04-13T07:16:09Z` | repository | Score 4/10 (admin enforcement, stale review dismissal, approvers, codeowners, last-push approval disabled on `main`) | Maintainer GitHub ruleset decision | none (active policy signal) | #390 / #425 | pending | maintainer | open |

## Summary Inventory (2026-12-21)

| Tool / Surface | Open Count | Confirmed Closed | Notes |
| --- | --- | --- | --- |
| Semgrep OSS | **1** | **0** | `#289` warning (compensating control active in `apps/web/nginx.conf`) |
| CodeQL | **3** | **0** | `#276`, `#247`, `#245` medium (compensating controls active in source) |
| Trivy | **4** | **0** | `#180`, `#181` medium (`KSV-0125`, stale `a6ca1a77` analysis); `#263`, `#264` low (`KSV-0020/0021`) |
| OpenSSF Scorecard | **5** | **0** | `#7`, `#16`, `#17`, `#20`, `#265` |
| **Total Code Scanning** | **13** | **0** | Down from 37 reported on 2026-11-04 |
| Dependabot alerts (separate surface) | **29** | — | 23 high, 6 moderate (reported by git push hook; dev/tooling transitive) |

## Verification & Governance Rules

- Authenticated `gh api` access to `code-scanning/alerts` is active (supersedes the 2026-11-05 note of `403`).
- `exception_status: pending maintainer` indicates **no** owner-approved dismissal exists yet; compensating controls do **not** close an alert.
- Optional post-push ingest check: `scripts/verify-code-scanning-workflow-health.mjs` (manual; not part of Security Full gate).
- Re-check alert states after each accepted `main` scan; never auto-dismiss from green CI alone.
