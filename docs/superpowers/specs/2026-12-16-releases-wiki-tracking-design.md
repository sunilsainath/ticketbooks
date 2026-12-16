# Releases, Deployments, Tags, Activity and Wiki: Design

Date: 2026-12-16. Status: plan agreed (decisions below); nothing built yet.

## Why

From the next release, the team ships to prod **by version**, and needs a record, per project, of **which tickets went to prod in each release**. The same work adds manual ticket tags, a full "who changed what" history, and a wiki for functionality docs and release notes.

## What already exists (reuse, don't rebuild)

| Need | Already in the codebase | Gap |
|---|---|---|
| Ticket tags | `Label` + `TicketLabel` models; the `labelIds` PATCH on `/api/tickets/[key]`; label filter on `/api/tickets`; `LabelChip`; label picker in `create-modal.tsx` | No UI to **create or manage** labels; no way to add or remove labels **on the ticket page** after creation |
| Ticket activity | `TicketHistory` + `recordHistory()` in `src/lib/history.ts`; Activity tab (`activity-timeline.tsx`) | Check that every field writes history (labels, custom fields, attachment delete, links, release); no **project-wide** activity feed |
| Audit | `AuditLog` + `audit()` | No change |
| CI hooks | `CiToken` (used today by test results) | Reuse for deployment events |
| Test sign-off | `TestPlan` (sprint-linked) | Link a plan to a release so that QA can block a release |
| Permissions | `Role.permissions` JSON + `src/lib/rbac.ts` | Add `release.manage`, `release.deploy_prod`, `wiki.edit` |
| MCP | 45 tools in `src/lib/mcp/tools.ts` | Add release and wiki tools |

## Phase 1: Tags and activity (small, ship first)

1. **Label management**: Project settings → Labels: create, rename, recolor and delete. `projectId = null` means a global label. New routes: `GET/POST /api/projects/[key]/labels`, `PATCH/DELETE /api/labels/[id]`.
2. **Tags on the ticket page**: a label picker in the right-hand meta panel. Typing a new name creates the label inline when the user has permission. It saves through the existing `labelIds` PATCH.
3. **Activity on every work item**: tickets already log title, description, type, status, priority, assignee, sprint, dates, points, estimate, labels, comments (add, edit, delete), attachments, SLA, archive, and creation (including from email). Test cases, plans and suites already have history (f62d814). Gaps to close:
   - labels: `updateTicket` writes `oldValue: ""` and writes a row even when nothing changed. It should record added and removed tags, e.g. "added *ui*, removed *backend*";
   - linking or unlinking a test case to a ticket (`testcases/service.ts`) leaves nothing in the **ticket's** activity;
   - adding a sub-task leaves nothing in the **parent's** activity;
   - new items get history from day one: release add and remove, deployed to QA or PROD, migration ticked, and every wiki page save (`WikiPageVersion`).
4. **Project activity feed**: `/projects/[key]/activity` lists `TicketHistory` joined to tickets in the project, newest first, with filters by user, field and date. It needs no new table.

## Phase 2: Releases and version-wise deployment (the core ask)

### Data model

```prisma
model Release {
  id           String   @id @default(cuid())
  projectId    String
  version      String            // strict semver MAJOR.MINOR.PATCH: 1.4.0, 1.4.1
  hasMigration Boolean  @default(false)
  migrationRunAt   DateTime?     // ticked by hand after the PROD deploy
  migrationRunById String?
  signedOffById    String?       // user holding release.deploy_prod
  signedOffAt      DateTime?
  name         String?           // "December release"
  status       String   @default("PLANNED") // PLANNED | IN_QA | READY | RELEASED | ROLLED_BACK
  plannedDate  DateTime?
  releasedAt   DateTime?         // first successful PROD deployment
  notes        String   @default("")  // release notes, markdown
  testPlanId   String?           // optional QA gate
  tickets      ReleaseTicket[]
  deployments  Deployment[]
  createdById  String?
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
  @@unique([projectId, version])
}

model ReleaseTicket {            // join table: a ticket can move to another release, or be re-shipped after a rollback
  releaseId String
  ticketId  String
  addedById String?
  addedAt   DateTime @default(now())
  // snapshot taken when the release is shipped to PROD, so later edits don't rewrite history
  shippedTitle  String?
  shippedStatus String?
  @@id([releaseId, ticketId])
  @@index([ticketId])
}

model Deployment {
  id          String   @id @default(cuid())
  releaseId   String
  environment String            // QA | PROD (mapped from Project.qaBranch / prodBranch)
  status      String            // SUCCESS | FAILED | ROLLED_BACK
  commitSha   String?
  deployedById String?          // null when CI deployed it with a token
  source      String @default("MANUAL") // MANUAL | CI
  notes       String?
  deployedAt  DateTime @default(now())
  @@index([releaseId, environment])
}
```

The ticket gets a **Fix version** field, which is its `ReleaseTicket` row, and an optional **Found in version** field (`foundInReleaseId` on Ticket) for bugs. That gives "escaped defect" counts for each release.

### Rules ("version-wise" enforced in the app)

- Each version is unique per project, and it must be **semver-greater** than the last `RELEASED` version. You cannot ship 1.3.0 after 1.4.0. The exception is a hotfix: `1.4.1` while `1.5.0` is still in QA is allowed.
- A **PROD deployment** is possible only from a `READY` release. A release becomes `READY` when:
  - every linked ticket is in a status with category `DONE`, or was moved out of the release on purpose;
  - the linked test plan, if any, has no failed or unrun points;
  - someone with `release.deploy_prod` (granted by an admin) has signed off.
- When the first PROD deployment succeeds, the app sets `status = RELEASED`, sets `releasedAt`, snapshots the ticket rows and **locks the ticket list**. Later changes need a new version.
- A rollback writes a `Deployment` row with status `ROLLED_BACK` and sets the release to `ROLLED_BACK`. Its tickets can then be re-added to the next version.
- Every change writes `recordHistory(field: "release")` on each affected ticket and an `audit()` entry for the release.

### Screens

- **Project → Releases**: a list of versions with status, dates, ticket count and environment badges (QA ✓ PROD ✓, plus "Migration pending").
- **Release page**: tickets grouped by type, a readiness checklist, deployment history, release notes, and a "Deploy to …" button.
- **"What's on prod"** for each project: the current PROD version, plus every ticket shipped in it and in earlier versions, with search. This answers "is ABC-123 in prod?". The ticket page shows the same thing: *Shipped in 1.4.0 → PROD on 12 Dec*.
- **Release notes**: auto-drafted from the ticket titles, grouped as Features, Fixes and Other, then edited by hand. They are published to the wiki (phase 3) and optionally emailed to project members through the existing `notify`/email code.

### CI

`GET /api/releases/gate` and `POST /api/releases/deployments` are both authenticated with the existing `CiToken` and called by the GitHub Action template. See "How the gate blocks a git-push deploy" below. The deployments call takes `{ project, version, environment, commitSha }`. A manual "Record deployment" button stays available for projects without the Action, and it applies the same gate.

## Phase 3: Wiki

```prisma
model WikiPage {
  id        String  @id @default(cuid())
  projectId String?           // null = org-wide space
  parentId  String?           // page tree
  slug      String
  title     String
  body      String  @default("")   // markdown
  kind      String  @default("PAGE") // PAGE | RELEASE_NOTES | FUNCTIONALITY
  releaseId String? @unique   // set when kind = RELEASE_NOTES
  version   Int     @default(1)
  createdById String?
  updatedById String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@unique([projectId, slug])
}

model WikiPageVersion {        // full body per save gives "who changed what" and diff/restore
  id String @id @default(cuid())
  pageId String
  version Int
  title String
  body String
  editedById String?
  createdAt DateTime @default(now())
  @@unique([pageId, version])
}
```

- **Tree navigation** for each project: Functionality / Release notes / How-to / anything else.
- **Page history**: a list of versions, a diff between any two, and restore. Edits use optimistic locking on `version`, like the test cases do.
- **Links**: `ABC-123` in a page becomes a link to the ticket. The ticket page shows "Referenced in wiki: …".
- **Search**: `ILIKE` on title and body at first; Postgres full-text search when it gets slow.
- **Rendering**: markdown needs one new dependency (`react-markdown`), sanitized. Pages are written in a plain textarea with a preview to start; a rich editor comes later if people ask.

## Phase 4: Other features that complete project tracking

In order of value for the effort:

1. **Ticket links**: blocks, is blocked by, relates to, duplicates. Release readiness uses "blocked by an open ticket" as a gate.
2. **Components / modules** for each project, as a functional area on each ticket. Each one links to a wiki "Functionality" page. Reports can then show defects by module.
3. **Git / PR linking**: a webhook parses `ABC-123` in commits and PRs and shows them on the ticket. It can suggest the release contents from the commits between two tags.
4. **Release reports**: tickets per release, cycle time, scope added after the release was planned, and escaped defects per version (from Found in version).
5. **Project health dashboard**: the open release and its readiness, overdue tickets, SLA breaches, the latest PROD version and its age, and the test pass rate.
6. **Release calendar / roadmap**: planned dates of upcoming versions for each project, on a timeline.
7. **Notifications**: watchers are notified when their ticket ships to PROD; members get release notes by email.
8. **MCP tools**: `list_releases`, `get_release`, `add_tickets_to_release`, `record_deployment`, `get_wiki_page`, `update_wiki_page`. With these, Claude can draft release notes and keep the functionality docs up to date.

Skipped on purpose: time tracking and worklogs (`estimateMinutes` already exists, and nobody has asked), per-environment approval workflows beyond one PROD sign-off, and real-time co-editing in the wiki.

## Decisions (2026-12-16)

1. **Deploys come from git pushes**: Vercel builds whatever is pushed. Database migrations are still run by hand. (This comes from the user's notes. The repo agrees: `.github/workflows` has only `sla-cron.yml`, and there is no deploy workflow.)
2. **Two environments, one branch each: QA and PROD.** Each project stores its branch names, `qaBranch` and `prodBranch`. `Deployment.environment` is `QA | PROD`. DEV and UAT are dropped.
3. **Admins decide who may release.** A super admin sets this in Settings > Roles (added later; there was no role editor before): the new `release.manage` and `release.deploy_prod` permissions are given to roles by an admin. There is no hard-coded "lead only" rule.
4. **A failed or unrun test plan blocks PROD.** It is a hard gate, not a warning.
5. **Versioning: strict semver `MAJOR.MINOR.PATCH`** (`1.4.0`). It sorts without ambiguity, a hotfix is a patch bump, and it matches git tags (`v1.4.0`). Free text like `2026.12-R1` can't be ordered reliably, and ordering is what "version-wise" depends on.

### How the gate blocks a git-push deploy

Strike can't stop a `git push`, so the block sits at the merge into the prod branch:

- Releases go to prod through a PR from `release/<version>` into `prodBranch`.
- A small GitHub Action (a template we provide) runs on that PR. It reads the version from the branch name and calls `GET /api/releases/gate?project=ABC&version=1.4.0` with the existing `CiToken`. The check fails unless the release is `READY`: all tickets done, the test plan passed, the version higher than the last one released, and a sign-off from someone with `release.deploy_prod`.
- GitHub **branch protection** on `prodBranch` requires that check. Until it passes, the merge is blocked, so Vercel never deploys.
- On push to `qaBranch` or `prodBranch`, the same Action calls `POST /api/releases/deployments` with the commit SHA. Strike records the deployment and, for PROD, marks the release `RELEASED` and locks its ticket list.

### Manual DB migrations

A release has a `hasMigration` flag. After a PROD deploy, a release with this flag shows **"Migration pending"** until someone ticks **"Migration run on PROD"**. The tick is recorded with who did it and when, in the release history and on each ticket's activity. It doesn't block the deploy, because migrations are often run straight after it, but the release isn't shown as fully done until the tick is in.

## Build order

Phase 1 → 2 → 3 → 4. Each phase is one migration and can ship on its own. Phase 2 does not depend on phase 3: release notes are stored on `Release.notes` until the wiki exists.
