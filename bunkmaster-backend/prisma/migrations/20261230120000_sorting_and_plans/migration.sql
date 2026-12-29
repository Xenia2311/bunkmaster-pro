-- Additive migration: no existing column or row is removed.
ALTER TABLE "StudyPassage" ADD COLUMN "heading" TEXT;

CREATE TABLE "PreparedTopic" (
    "userId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "topicKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PreparedTopic_pkey" PRIMARY KEY ("userId", "subjectId", "topicKey")
);
CREATE TABLE "ExamDate" (
    "userId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    CONSTRAINT "ExamDate_pkey" PRIMARY KEY ("userId", "subjectId")
);
CREATE TABLE "StudySettings" (
    "userId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "minutesPerDay" INTEGER NOT NULL DEFAULT 120,
    CONSTRAINT "StudySettings_pkey" PRIMARY KEY ("userId", "sectionId")
);
CREATE TABLE "CombinedFile" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "visibility" "DocumentVisibility" NOT NULL DEFAULT 'section',
    "examType" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "statusNote" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "pagesRead" INTEGER NOT NULL DEFAULT 0,
    "pagesTotal" INTEGER NOT NULL DEFAULT 0,
    "pages" JSONB,
    "parts" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CombinedFile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CombinedFile_sectionId_uploadedById_idx" ON "CombinedFile"("sectionId", "uploadedById");

ALTER TABLE "PreparedTopic" ADD CONSTRAINT "PreparedTopic_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PreparedTopic" ADD CONSTRAINT "PreparedTopic_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExamDate" ADD CONSTRAINT "ExamDate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExamDate" ADD CONSTRAINT "ExamDate_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudySettings" ADD CONSTRAINT "StudySettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudySettings" ADD CONSTRAINT "StudySettings_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CombinedFile" ADD CONSTRAINT "CombinedFile_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CombinedFile" ADD CONSTRAINT "CombinedFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
