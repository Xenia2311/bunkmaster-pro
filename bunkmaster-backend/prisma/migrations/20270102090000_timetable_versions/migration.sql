-- Additive: no existing row or column is changed or removed.
ALTER TABLE "Section" ADD COLUMN "timetableFrom" DATE, ADD COLUMN "pausedFrom" DATE;
CREATE TABLE "TimetableVersion" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "from" DATE,
    "to" DATE NOT NULL,
    "slots" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TimetableVersion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TimetableVersion_sectionId_to_idx" ON "TimetableVersion"("sectionId", "to");
ALTER TABLE "TimetableVersion" ADD CONSTRAINT "TimetableVersion_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;
