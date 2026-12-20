# Dependabot PR triage (#393)

[ADR-032](../adr/ADR-032-dependabot-ownership.md) assigns version updates to
[Dependabot](../../.github/dependabot.yml). All schedules are weekly.
Limits apply to open version-update PRs. Security updates have a separate queue.

| Day | Ecosystem | Directory | Limit | Verify |
| --- | --- | --- | ---: | --- |
| Monday | GitHub Actions | `/` | 5 | Full commit pins and matching action versions |
| Tuesday | npm | `/` | 2 | Shared pnpm lockfile, workspace importers and catalog |
| Wednesday | Cargo | `/apps/web/src-tauri` | 1 | Rust toolchain, Tauri plugins and platform builds |
| Thursday | Docker | `/` | 1 | Both Dockerfiles, base digests and image scans |
| Friday | Docker Compose | `/` | 1 | Development and production image references |

## Investigate a stalled queue

1. Inspect [update logs](https://github.com/qnbs/Nexus-HEMS-Dash/network/updates).
   Record the ecosystem, revision, processed manifests and first error in #393.
   Check the PR limit and existing branches before requesting a retry.
2. For npm, confirm a single Node major in `.nvmrc` and use Corepack with the
   root `packageManager` version. Check `pnpm install --frozen-lockfile` and
   both production and full audits. Compare catalog entries with the lockfile.
3. Check each intended file against the updater log. Track missing discovery
   separately, including Dockerfile.server, Compose variants and transitive
   overrides. Use a focused manual PR for uncovered updates.
4. Review majors separately. Verify fixes against fresh main alerts in #430.
   Follow the [merge procedure](pr-review-correction-loop.md) for every PR.
   Never merge an update on a green updater job alone.

The [October inventory](../Dependabot-Inventory-2026-10-03.md) records the
previous configuration. Its Renovate ownership has been retired.
