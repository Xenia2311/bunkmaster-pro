-- Additive: no existing row or column is changed or removed.
ALTER TABLE "Section" ADD COLUMN "semester" TEXT, ADD COLUMN "archivedAt" TIMESTAMP(3), ADD COLUMN "semesterEndDate" DATE, ADD COLUMN "liveSectionId" TEXT;
CREATE INDEX "Section_liveSectionId_idx" ON "Section"("liveSectionId");
