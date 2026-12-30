-- Additive: only a new table.
CREATE TABLE "RoomChange" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "timetableSlotId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "batchNumber" INTEGER NOT NULL DEFAULT 0,
    "room" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RoomChange_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RoomChange_sectionId_date_timetableSlotId_subjectId_batchNu_key" ON "RoomChange"("sectionId", "date", "timetableSlotId", "subjectId", "batchNumber");
ALTER TABLE "RoomChange" ADD CONSTRAINT "RoomChange_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE CASCADE ON UPDATE CASCADE;
