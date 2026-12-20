---
name: hems-security-supplychain
description: Nexus-HEMS DevSecOps, GitHub Actions hardening, code-scanning triage (CodeQL, Semgrep, Trivy, OpenSSF Scorecard), Helm contracts, and dependency supply-chain hygiene. Use when editing .github/workflows, Dockerfiles, Helm charts, pnpm/Cargo/Python lockfiles, or triaging security alerts.
---

# Nexus-HEMS Security & Supply-Chain Workflow

Canonical authority remains in `docs/runbooks/security-full-gate.md`, `docs/runbooks/code-scanning-tool-health-421.md`, `docs/runbooks/dependabot-pr-triage-393.md`, `docs/adr/ADR-027-layered-quality-platforms.md`, and `docs/adr/ADR-032-dependabot-ownership.md`.

## 1. Supply-Chain Pinning Standards

- **GitHub Actions:** Pin every third-party action to a full 40-character commit SHA with a trailing version comment (`# vX.Y.Z`). Keep workflow-level `permissions: {}` and grant least-privilege job permissions. Set `persist-credentials: false` on `actions/checkout` steps that do not push.
- **Containers:** Pin base images by full `@sha256:` digest in `Dockerfile`, `Dockerfile.server`, and Compose/Helm manifests. Never raise `nginxinc/nginx-unprivileged` UID (`101`) blindly without verifying `/var/cache/nginx` ownership.
- **Python CI tools:** Compile requirements with `uv pip compile --generate-hashes --only-binary=:all:` and install with `pip install --require-hashes --only-binary=:all: -r <file>`.
- **Node & pnpm:** Maintain the Node 24 LTS production baseline (`CLAUDE.md`) and `pnpm@10.34.10`. Hold Node major bumps (e.g., Node 26) until explicitly qualified under `docs/adr/ADR-032-dependabot-ownership.md`.

## 2. Local Pre-Push Verification Commands

Run only the checks relevant to the touched surface, sequentially:

- **Workflows:** `actionlint <workflow.yml>` and `zizmor --offline <workflow.yml>`
- **Shell scripts:** `shellcheck <script.sh>`
- **Repo guards:** `pnpm test:conflict-markers` and `pnpm check:invariants`
- **Production audit:** `pnpm audit --audit-level=high --prod` (must remain 0 high/critical)
- **Helm charts:** `pnpm check:helm-trusted` and `pnpm check:helm-wal` (requires `helm` 3.x)
- **Secrets & bidi:** `pnpm security:trojan`, `gitleaks git --pre-commit --staged` (uncommitted staged changes), and `gitleaks git --log-opts="origin/main..HEAD"` (outgoing commits before push)

## 3. Code-Scanning & Alert Triage

- Reconcile live alerts via `gh api --paginate 'repos/qnbs/Nexus-HEMS-Dash/code-scanning/alerts?state=open&per_page=100'` before acting on historical issue text.
- Fix true positives in code; document intentional false positives or compensating controls in `docs/runbooks/code-scanning-alert-acceptance-ledger-421.md` rather than weakening scanner rules.
- For workflow changes that only trigger on `push: [main]` (e.g., `.github/workflows/graphify.yml`, `.github/workflows/scorecard.yml`), verify the resulting `main` workflow run and alert closure after merge.
