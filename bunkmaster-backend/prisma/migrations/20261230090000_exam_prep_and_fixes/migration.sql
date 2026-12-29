-- Additive migration: no existing column or row is removed.

-- More branches, and several divisions/colleges per branch + year
ALTER TYPE "Branch" ADD VALUE IF NOT EXISTS 'ECE';
ALTER TYPE "Branch" ADD VALUE IF NOT EXISTS 'EEE';
ALTER TYPE "Branch" ADD VALUE IF NOT EXISTS 'ME';
ALTER TYPE "Branch" ADD VALUE IF NOT EXISTS 'CE';
ALTER TYPE "Branch" ADD VALUE IF NOT EXISTS 'OTHER';
ALTER TABLE "Section" ADD COLUMN "division" TEXT;
DROP INDEX "Section_branch_year_key";
CREATE INDEX "Section_branch_year_idx" ON "Section"("branch", "year");

-- Forced password change for imported accounts, and token invalidation
ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);

ALTER TABLE "SectionMembership" ALTER COLUMN "batchNumber" SET DEFAULT 1;
CREATE INDEX "AttendanceRecord_subjectId_date_idx" ON "AttendanceRecord"("subjectId", "date");

-- Exam prep
CREATE TYPE "DocumentKind" AS ENUM ('pyq', 'notes', 'book', 'syllabus');
CREATE TYPE "DocumentVisibility" AS ENUM ('section', 'private');
CREATE TYPE "DocumentStatus" AS ENUM ('processing', 'ready', 'failed');

CREATE TABLE "StudyDocument" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "visibility" "DocumentVisibility" NOT NULL DEFAULT 'section',
    "title" TEXT NOT NULL,
    "examYear" INTEGER,
    "examType" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'processing',
    "statusNote" TEXT,
    "pageCount" INTEGER,
    "usedOcr" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudyDocument_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "StudyDocumentFile" (
    "documentId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    CONSTRAINT "StudyDocumentFile_pkey" PRIMARY KEY ("documentId")
);
CREATE TABLE "StudyPassage" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "page" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    CONSTRAINT "StudyPassage_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PaperQuestion" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT,
    "text" TEXT NOT NULL,
    "marks" DOUBLE PRECISION,
    CONSTRAINT "PaperQuestion_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PreparedQuestion" (
    "userId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PreparedQuestion_pkey" PRIMARY KEY ("userId", "questionId")
);
CREATE TABLE "StudyGuide" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "topicHash" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudyGuide_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudyDocument_sectionId_subjectId_idx" ON "StudyDocument"("sectionId", "subjectId");
CREATE INDEX "StudyPassage_documentId_idx" ON "StudyPassage"("documentId");
CREATE INDEX "PaperQuestion_documentId_idx" ON "PaperQuestion"("documentId");
CREATE UNIQUE INDEX "StudyGuide_subjectId_topicHash_key" ON "StudyGuide"("subjectId", "topicHash");
CREATE INDEX "StudyGuide_createdById_createdAt_idx" ON "StudyGuide"("createdById", "createdAt");

ALTER TABLE "StudyDocument" ADD CONSTRAINT "StudyDocument_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudyDocument" ADD CONSTRAINT "StudyDocument_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudyDocument" ADD CONSTRAINT "StudyDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudyDocumentFile" ADD CONSTRAINT "StudyDocumentFile_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "StudyDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudyPassage" ADD CONSTRAINT "StudyPassage_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "StudyDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaperQuestion" ADD CONSTRAINT "PaperQuestion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "StudyDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PreparedQuestion" ADD CONSTRAINT "PreparedQuestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PreparedQuestion" ADD CONSTRAINT "PreparedQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "PaperQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudyGuide" ADD CONSTRAINT "StudyGuide_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
