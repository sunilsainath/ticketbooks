# Shipping by version

Each project ships to PROD by strict semver version (`1.4.0`). Strike keeps the record of what went in each version.

## Day to day

1. **Create the version**: Project > Releases > New release. Tick "manual DB migration" if one is needed. Needs `release.manage`.
2. **Add tickets** by key on the release page. Link a test plan if QA must pass first.
3. **Deploy to QA** from the `qa` branch, then record it (button, or the CI action). Needs `release.manage`.
4. **Fix what the readiness checklist shows**: all tickets done, test plan with no failed or unrun points, version order. Then someone with `release.deploy_prod` clicks **Sign off for PROD**. Changing the tickets or test plan asks for a new sign-off.
5. **Ship**: open a PR `release/1.4.0` into the PROD branch. The `release-gate` check fails until the checklist is green. Merge it, and the host deploys.
6. **Record PROD**: the CI action does it on push (or use "Record PROD deployment"). The first success marks the version `RELEASED`, snapshots each ticket's title and status, and locks the ticket list.
7. **Migration**: when the release has one, it shows "Migration pending" until someone with `release.deploy_prod` ticks "Migration run on PROD". It never blocks the deploy.

## Rules

- A version must be higher than the highest released version. Hotfix exception: same `MAJOR.MINOR` as a released version with a higher patch (`1.4.1` is fine while `1.5.0` is still in QA).
- Rollback (`release.deploy_prod`) marks the version `ROLLED_BACK`; its tickets can be added to a newer version.
- Every change is written to each ticket's Activity tab and to the audit log.

## API (CI token or session)

- `GET /api/releases/gate?project=OPS&version=1.4.0` returns `{ ready, checklist: [{ id, label, ok, reason }], release }`: 200 when ready, 409 when not.
- `POST /api/releases/deployments` with `{ project, version, environment: "QA"|"PROD", status?, commitSha?, notes? }`. PROD applies the same gate (409 when not ready).

See `release-gate.yml` for the GitHub Action template (needs a `STRIKE_CI_TOKEN` secret and branch protection requiring the check).
