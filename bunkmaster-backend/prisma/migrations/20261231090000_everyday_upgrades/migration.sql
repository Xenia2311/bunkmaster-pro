-- Additive: no existing row or column is removed.
ALTER TABLE "SectionMembership" ADD COLUMN "targetPercent" INTEGER NOT NULL DEFAULT 75;
ALTER TABLE "Section" ADD COLUMN "batchRanges" JSONB;
ALTER TABLE "Subject" ADD COLUMN "shortName" TEXT, ADD COLUMN "teacher" TEXT, ADD COLUMN "teacherInitials" TEXT;
ALTER TABLE "TimetableSlot" ADD COLUMN "teacher" TEXT, ADD COLUMN "room" TEXT;
ALTER TABLE "TimetableLabSlot" ADD COLUMN "teacher" TEXT, ADD COLUMN "room" TEXT;
-- A lab can be cancelled for one batch only; empty means everyone
ALTER TABLE "Cancellation" ADD COLUMN "batchNumber" INTEGER;

-- Extra lectures: a time, online or in person, one batch or everyone, several a day
ALTER TABLE "ExtraLecture" ADD COLUMN "startTime" TEXT, ADD COLUMN "online" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "batchNumber" INTEGER;
DROP INDEX IF EXISTS "ExtraLecture_sectionId_subjectId_date_key";
CREATE INDEX "ExtraLecture_sectionId_date_idx" ON "ExtraLecture"("sectionId", "date");
ALTER TABLE "AttendanceRecord" ADD COLUMN "extraLectureId" TEXT;
-- Link attendance already taken for extra lectures. Should a student ever have two
-- rows for one lecture, the one a class rep marked (then the newest) is linked.
UPDATE "AttendanceRecord" r SET "extraLectureId" = x.extra
FROM (
  SELECT a."id" AS record, e."id" AS extra,
         ROW_NUMBER() OVER (PARTITION BY a."userId", e."id" ORDER BY a."markedByCR" DESC, a."updatedAt" DESC) AS n
  FROM "AttendanceRecord" a JOIN "ExtraLecture" e ON e."subjectId" = a."subjectId" AND e."date" = a."date"
  WHERE a."timetableSlotId" IS NULL
) x WHERE x.record = r."id" AND x.n = 1;
CREATE UNIQUE INDEX "AttendanceRecord_userId_extraLectureId_key" ON "AttendanceRecord"("userId", "extraLectureId");
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_extraLectureId_fkey" FOREIGN KEY ("extraLectureId") REFERENCES "ExtraLecture"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AttendanceFlag" (
    "id" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "markedAs" "AttendanceStatus" NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "AttendanceFlag_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttendanceFlag_recordId_key" ON "AttendanceFlag"("recordId");
ALTER TABLE "AttendanceFlag" ADD CONSTRAINT "AttendanceFlag_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "AttendanceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PasswordReset" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");
CREATE INDEX "PasswordReset_userId_idx" ON "PasswordReset"("userId");
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
