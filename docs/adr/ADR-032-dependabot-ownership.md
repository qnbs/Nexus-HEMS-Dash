# ADR-032: Dependabot ownership and pnpm version selection

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Maintainer
- **Supersedes:** Dependency ownership in [ADR-027](ADR-027-layered-quality-platforms.md)
- **Related:** #393, #430, [triage runbook](../runbooks/dependabot-pr-triage-393.md)

## Context

The [December 20 Renovate run](https://github.com/qnbs/Nexus-HEMS-Dash/actions/runs/50584150112)
finished successfully while skipping the updater. Its configuration depended on a
separate token and permitted automatic merges. Dependabot already manages Actions.
Multiple pnpm pins also drifted between CI, the development container and the workspace.

## Decision

Use Dependabot for version proposals across Actions, npm, Cargo, Docker and Docker
Compose. Remove the self-hosted Renovate workflow and configuration. Use the root
`packageManager` field to select pnpm in automation and development. Keep major
migrations separate and apply the same authorization and review process to bot PRs.

## Consequences

The repository needs no Renovate token or second updater schedule. Maintainers
must check updater logs and verify that workspace catalogs, image variants and
transitive overrides receive appropriate updates. Dependabot proposals do not
replace audits, image scans or platform-specific builds. Reversing this decision
requires assigning each ecosystem to one owner before enabling a replacement.
