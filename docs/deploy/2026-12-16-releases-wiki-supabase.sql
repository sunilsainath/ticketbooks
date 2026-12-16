-- Run once in the Supabase SQL Editor, AFTER the code is deployed or just before: either order is safe,
-- but the release, wiki, link and component pages return errors until this has run.
-- It is all-or-nothing: on any error nothing changes.
-- If it says relation "Release" already exists, it has already been applied and there is nothing to do.
-- It will fail on the last index if prod already has two org-wide wiki pages with the same slug (impossible before this release: the wiki is new).
BEGIN;

-- ===== 20261216112227_releases_wiki_tracking =====
-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "prodBranch" TEXT,
ADD COLUMN     "qaBranch" TEXT,
ADD COLUMN     "repoUrl" TEXT;

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "componentId" TEXT,
ADD COLUMN     "foundInReleaseId" TEXT;

-- CreateTable
CREATE TABLE "Release" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "plannedDate" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "notes" TEXT NOT NULL DEFAULT '',
    "testPlanId" TEXT,
    "hasMigration" BOOLEAN NOT NULL DEFAULT false,
    "migrationRunAt" TIMESTAMP(3),
    "migrationRunById" TEXT,
    "signedOffById" TEXT,
    "signedOffAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseTicket" (
    "releaseId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "addedById" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shippedTitle" TEXT,
    "shippedStatus" TEXT,

    CONSTRAINT "ReleaseTicket_pkey" PRIMARY KEY ("releaseId","ticketId")
);

-- CreateTable
CREATE TABLE "Deployment" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "commitSha" TEXT,
    "deployedById" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "notes" TEXT,
    "deployedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WikiPage" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "parentId" TEXT,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'PAGE',
    "releaseId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WikiPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WikiPageVersion" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "editedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WikiPageVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketLink" (
    "id" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Component" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "wikiPageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Component_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommitLink" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "author" TEXT,
    "url" TEXT,
    "branch" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'COMMIT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommitLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Release_projectId_version_key" ON "Release"("projectId", "version");

-- CreateIndex
CREATE INDEX "ReleaseTicket_ticketId_idx" ON "ReleaseTicket"("ticketId");

-- CreateIndex
CREATE INDEX "Deployment_releaseId_environment_idx" ON "Deployment"("releaseId", "environment");

-- CreateIndex
CREATE UNIQUE INDEX "WikiPage_releaseId_key" ON "WikiPage"("releaseId");

-- CreateIndex
CREATE UNIQUE INDEX "WikiPage_projectId_slug_key" ON "WikiPage"("projectId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "WikiPageVersion_pageId_version_key" ON "WikiPageVersion"("pageId", "version");

-- CreateIndex
CREATE INDEX "TicketLink_toId_idx" ON "TicketLink"("toId");

-- CreateIndex
CREATE UNIQUE INDEX "TicketLink_fromId_toId_type_key" ON "TicketLink"("fromId", "toId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "Component_projectId_name_key" ON "Component"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "CommitLink_ticketId_sha_kind_key" ON "CommitLink"("ticketId", "sha", "kind");

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_foundInReleaseId_fkey" FOREIGN KEY ("foundInReleaseId") REFERENCES "Release"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "Component"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_testPlanId_fkey" FOREIGN KEY ("testPlanId") REFERENCES "TestPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseTicket" ADD CONSTRAINT "ReleaseTicket_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseTicket" ADD CONSTRAINT "ReleaseTicket_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "WikiPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPage" ADD CONSTRAINT "WikiPage_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WikiPageVersion" ADD CONSTRAINT "WikiPageVersion_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "WikiPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketLink" ADD CONSTRAINT "TicketLink_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketLink" ADD CONSTRAINT "TicketLink_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Component" ADD CONSTRAINT "Component_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Component" ADD CONSTRAINT "Component_wikiPageId_fkey" FOREIGN KEY ("wikiPageId") REFERENCES "WikiPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitLink" ADD CONSTRAINT "CommitLink_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===== 20261216120419_wiki_org_slug_unique =====
-- Postgres treats NULLs as distinct, so @@unique([projectId, slug]) does not stop two org-wide pages sharing a slug.
-- Partial index (not representable in schema.prisma).
CREATE UNIQUE INDEX "WikiPage_org_slug_key" ON "WikiPage"("slug") WHERE "projectId" IS NULL;

-- Everyone who works on tickets can edit the wiki. Admin already has "*".
-- release.manage and release.deploy_prod are NOT granted here: a super admin gives them to roles in Settings > Roles (or the update_role_permissions MCP tool).
UPDATE "Role"
SET "permissions" = "permissions" || '["wiki.edit"]'::jsonb
WHERE "name" IN ('Manager', 'Employee')
  AND NOT "permissions" @> '["wiki.edit"]'::jsonb;

-- Record the migrations, so Prisma reports the database as up to date
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
    VALUES (gen_random_uuid()::text, '7328a27ed9a421b0fb26c36c4854abfcdfd0f043f0ef7ea2e49d0f3a3903482c', '20261216112227_releases_wiki_tracking', now(), now(), 1);
    INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
    VALUES (gen_random_uuid()::text, '7f9d78c19fa6994bf3486544183f18dd3d2ba05a80ab008d2a1b4b93cbcbadef', '20261216120419_wiki_org_slug_unique', now(), now(), 1);
  END IF;
END $$;

COMMIT;
