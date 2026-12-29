-- Additive migration: no existing column or row is removed.
-- Files are stored in 1 MB pieces so a big upload can't exhaust a small server's memory.
CREATE TABLE "FileChunk" (
    "id" TEXT NOT NULL,
    "documentId" TEXT,
    "combinedId" TEXT,
    "position" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    CONSTRAINT "FileChunk_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FileChunk_documentId_position_idx" ON "FileChunk"("documentId", "position");
CREATE INDEX "FileChunk_combinedId_position_idx" ON "FileChunk"("combinedId", "position");
ALTER TABLE "FileChunk" ADD CONSTRAINT "FileChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "StudyDocumentFile"("documentId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FileChunk" ADD CONSTRAINT "FileChunk_combinedId_fkey" FOREIGN KEY ("combinedId") REFERENCES "CombinedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
