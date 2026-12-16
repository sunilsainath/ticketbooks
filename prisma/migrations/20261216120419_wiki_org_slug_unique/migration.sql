-- Postgres treats NULLs as distinct, so @@unique([projectId, slug]) does not stop two org-wide pages sharing a slug.
-- Partial index (not representable in schema.prisma).
CREATE UNIQUE INDEX "WikiPage_org_slug_key" ON "WikiPage"("slug") WHERE "projectId" IS NULL;
