const express = require("express");
const { body, validationResult } = require("express-validator");
const prisma = require("../utils/prisma");
const { requireAuth, requireSectionRole } = require("../middleware/auth");
const { dateOnly, syncAttendanceForSection } = require("../utils/attendanceSync");

const router = express.Router({ mergeParams: true });

/**
 * GET /sections/:sectionId/extra-lectures
 * List all extra lectures with attendance summary.
 */
router.get("/", requireAuth, requireSectionRole(null), async (req, res, next) => {
  try {
    const sectionId = req.params.sectionId;

    const extras = await prisma.extraLecture.findMany({
      where: { sectionId },
      include: {
        subject:   { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: { date: "desc" },
    });

    // Attach attendance summary for each extra lecture
    const extrasWithAttendance = await Promise.all(
      extras.map(async (extra) => {
        const records = await prisma.attendanceRecord.findMany({
          where: { extraLectureId: extra.id },
          include: {
            user: { select: { id: true, name: true } },
          },
        });

        // Get roll numbers from memberships
        const memberships = await prisma.sectionMembership.findMany({
          where: { sectionId, userId: { in: records.map((r) => r.userId) } },
          select: { userId: true, rollNumber: true, batchNumber: true },
        });
        const memberMap = Object.fromEntries(memberships.map((m) => [m.userId, m]));

        const attendance = records
          .map((r) => ({
            recordId:   r.id,
            userId:     r.userId,
            name:       r.user.name,
            rollNumber: memberMap[r.userId]?.rollNumber ?? null,
            batchNumber: memberMap[r.userId]?.batchNumber ?? null,
            status:     r.status,
          }))
          .sort((a, b) => {
            if (a.rollNumber !== null && b.rollNumber !== null) return a.rollNumber - b.rollNumber;
            if (a.rollNumber !== null) return -1;
            if (b.rollNumber !== null) return 1;
            const sA = a.name.trim().split(/\s+/).pop().toLowerCase();
            const sB = b.name.trim().split(/\s+/).pop().toLowerCase();
            return sA.localeCompare(sB);
          });

        const attended = attendance.filter((r) => r.status === "attended").length;

        return {
          id:          extra.id,
          date:        extra.date,
          subject:     extra.subject,
          reason:      extra.reason,
          startTime:   extra.startTime,
          online:      extra.online,
          batchNumber: extra.batchNumber,
          createdBy:   extra.createdBy,
          attendance,
          summary: {
            total:    attendance.length,
            attended,
            unmarked: attendance.filter((r) => r.status === "not_yet_occurred").length,
            missed:   attendance.filter((r) => r.status === "missed").length,
          },
        };
      })
    );

    res.json({ extraLectures: extrasWithAttendance });
  } catch (err) { next(err); }
});

/**
 * POST /sections/:sectionId/extra-lectures
 * CR/SR: log an extra lecture and take attendance in one shot.
 * Uses createMany + updateMany for speed instead of per-record loops.
 */
router.post(
  "/",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("date").isISO8601().withMessage("date must be YYYY-MM-DD"),
    body("subjectId").isString().notEmpty(),
    body("reason").optional().isString(),
    body("startTime").optional({ values: "falsy" }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage("The time must look like 18:00."),
    body("online").optional().isBoolean().toBoolean(),
    body("batchNumber").optional({ values: "falsy" }).isInt({ min: 1, max: 4 }).withMessage("Batches are 1 to 4.").toInt(),
    body("notify").optional().isBoolean().toBoolean(),
    // Leave attendance out to schedule a lecture and mark it later
    body("attendance").optional().isArray(),
    body("attendance.*.userId").isString().notEmpty(),
    body("attendance.*.status").isIn(["attended", "missed"]),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: errors.array()[0].msg === "Invalid value" ? "Validation failed" : errors.array()[0].msg, details: errors.array() });
      }

      const { date, subjectId, reason, online = false, notify, attendance = [] } = req.body;
      const startTime = req.body.startTime || null, batchNumber = req.body.batchNumber || null;
      const sectionId  = req.params.sectionId;
      const targetDate = dateOnly(date);

      const subject = await prisma.subject.findFirst({ where: { id: subjectId, sectionId } });
      if (!subject) return res.status(400).json({ error: "subjectId is invalid for this section" });

      const memberIds = new Set(
        (await prisma.sectionMembership.findMany({
          where: { sectionId, ...(batchNumber ? { batchNumber } : {}) }, select: { userId: true },
        })).map((m) => m.userId)
      );
      const invalid = attendance.filter((a) => !memberIds.has(a.userId));
      if (invalid.length > 0) {
        return res.status(400).json({ error: batchNumber ? `Some of these students aren't in batch ${batchNumber}.` : "Some userIds are not members of this section" });
      }

      // The same subject at the same time is the same lecture, saved again
      const same = await prisma.extraLecture.findFirst({ where: { sectionId, subjectId, date: targetDate, startTime, batchNumber } });
      const extra = same
        ? await prisma.extraLecture.update({ where: { id: same.id }, data: { reason: reason || null, online } })
        : await prisma.extraLecture.create({ data: { sectionId, subjectId, date: targetDate, startTime, online, batchNumber, reason: reason || null, createdById: req.user.id } });
      if (notify && !same) {
        const day = targetDate.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
        await prisma.announcement.create({ data: { sectionId, type: "notice", date: targetDate, createdById: req.user.id, title: `Extra ${online ? "online " : ""}lecture: ${subject.name}, ${day}${startTime ? ` at ${startTime}` : ""}`.slice(0, 200), body: [batchNumber ? `Batch ${batchNumber} only.` : "", reason || ""].filter(Boolean).join(" ") || null } });
      }
      // Everyone it applies to gets it on their Today page
      await syncAttendanceForSection(sectionId, targetDate, targetDate);

      const existing = await prisma.attendanceRecord.findMany({
        where: { extraLectureId: extra.id },
        select: { id: true, userId: true, status: true, markedByCR: true },
      });
      const existingMap = new Map(existing.map((r) => [r.userId, r]));

      // Split into creates and updates
      const toCreate  = [];
      const toUpdate  = [];

      for (const entry of attendance) {
        const rec = existingMap.get(entry.userId);
        if (rec) {
          if (rec.status !== entry.status || !rec.markedByCR) {
            toUpdate.push({ id: rec.id, status: entry.status });
          }
        } else {
          toCreate.push({
            userId:          entry.userId,
            subjectId,
            date:            targetDate,
            extraLectureId:  extra.id,
            status:          entry.status,
            markedByCR:      true,
          });
        }
      }

      // Batch create
      let created = 0;
      if (toCreate.length > 0) {
        const result = await prisma.attendanceRecord.createMany({
          data:            toCreate,
          skipDuplicates:  true,
        });
        created = result.count;
      }

      // Batch update (Prisma doesn't support bulk update with different values,
      // so we update in parallel — much faster than sequential)
      if (toUpdate.length > 0) {
        await Promise.all(
          toUpdate.map((u) =>
            prisma.attendanceRecord.update({
              where: { id: u.id },
              data:  { status: u.status, markedByCR: true },
            })
          )
        );
      }

      res.status(201).json({
        extraLecture: extra,
        created,
        updated: toUpdate.length,
        total:   attendance.length,
      });
    } catch (err) { next(err); }
  }
);

/**
 * PATCH /sections/:sectionId/extra-lectures/:extraLectureId/attendance
 * CR/SR: update a single attendance record for an extra lecture.
 * body: { recordId, status }
 */
router.patch(
  "/:extraLectureId/attendance",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  [
    body("recordId").isString().notEmpty(),
    body("status").isIn(["attended", "missed"]),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Validation failed", details: errors.array() });
      }

      const { recordId, status } = req.body;

      const extra = await prisma.extraLecture.findFirst({
        where: { id: req.params.extraLectureId, sectionId: req.params.sectionId },
      });
      if (!extra) return res.status(404).json({ error: "Extra lecture not found" });

      // Only records that belong to this extra lecture
      const record = await prisma.attendanceRecord.findFirst({
        where: { id: recordId, extraLectureId: extra.id },
      });
      if (!record) return res.status(404).json({ error: "Attendance record not found" });

      const updated = await prisma.attendanceRecord.update({
        where: { id: recordId },
        data:  { status, markedByCR: true },
      });

      res.json({ record: updated });
    } catch (err) { next(err); }
  }
);

/**
 * DELETE /sections/:sectionId/extra-lectures/:extraLectureId
 * CR/SR: delete extra lecture and its attendance records.
 */
router.delete(
  "/:extraLectureId",
  requireAuth,
  requireSectionRole(["cr", "sr"]),
  async (req, res, next) => {
    try {
      const extra = await prisma.extraLecture.findFirst({
        where: { id: req.params.extraLectureId, sectionId: req.params.sectionId },
      });
      if (!extra) return res.status(404).json({ error: "Extra lecture not found" });

      await prisma.attendanceRecord.deleteMany({ where: { extraLectureId: extra.id } });
      await prisma.extraLecture.delete({ where: { id: extra.id } });

      res.json({ success: true });
    } catch (err) { next(err); }
  }
);

module.exports = router;
